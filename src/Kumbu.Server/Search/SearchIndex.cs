// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Attachments;
using Kumbu.Server.Metrics;
using Kumbu.Server.Providers;
using Kumbu.Server.Vaults;
using MongoDB.Driver;

namespace Kumbu.Server.Search;

/// <summary>
/// Keeps the embeddings of unlocked vaults current, in the background (concept §6): a written note is queued,
/// split into chunks, and only chunks whose text changed are embedded again. The embeddings are sealed in
/// MongoDB (<c>embeddings</c>) and held in the vault's working set, so a search is dot products in memory.
/// A vault catches up when it is unlocked, so nothing written while it was locked, or before a restart, is missed.
/// Each vault is embedded by its own provider (<see cref="UnlockedVault.EmbeddingProvider"/>): the internal model,
/// or an external one its owner opted in to or the instance's default.
/// A PDF's pages are embedded under its path as a note's sections are, each page with text in chunks
/// (<see cref="EmbeddedChunk.StartLine"/> = the page number, <see cref="EmbeddedChunk.Part"/> = the chunk's on the
/// page), from its stored analysis, once that is there.
/// Embeddings remember the chunking's scheme (<see cref="ChunkBound.Scheme"/>): those of another are chunked anew,
/// and only texts that changed are embedded again.
/// </summary>
public sealed class SearchIndex : BackgroundService
{
    private readonly VaultCatalog _catalog;
    private readonly EmbeddingProviders _providers;
    private readonly ILogger<SearchIndex> _log;
    private readonly PdfAnalyses? _analyses;
    private readonly ChunkTokenizer? _tokenizer;
    private readonly ProviderUsage? _usage;
    private readonly EmbeddingLimits? _limits;
    private readonly TimeProvider _time;
    // A queue per route (EmbeddingProviders.RouteOf): per provider, and per key for BYOK. The configured providers' are
    // made with the index, a key's when its first vault is queued; each runs from ExecuteAsync on, serving owners in turn.
    private readonly ConcurrentDictionary<string, OwnerQueue> _queues = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<(string Route, string Vault, VaultPath Path), byte> _queued = new();
    // How many of _queued are each vault's on each route: counted, not looked for, as the vault list asks it often.
    private readonly ConcurrentDictionary<(string Route, string Vault), int> _queuedPerVault = new();
    private readonly ConcurrentDictionary<string, EmbeddingProvider> _routes = new(StringComparer.Ordinal);
    private readonly List<Task> _runs = [];
    private CancellationToken? _running;
    // Notes and PDFs whose last attempt failed, at which version and under which scheme (see Requeue).
    private readonly ConcurrentDictionary<(string Vault, VaultPath Path), (string Version, string Scheme)> _failed = new();
    private int _busy;
    // What each route's queue is indexing now.
    private readonly ConcurrentDictionary<string, (string Vault, VaultPath Path)> _indexing = new(StringComparer.Ordinal);
    // Each route whose provider doesn't answer the index, since when; gone with its next answer. A failed search doesn't count.
    private readonly ConcurrentDictionary<string, DateTimeOffset> _unanswered = new(StringComparer.Ordinal);
    private readonly CancellationTokenSource _stopping = new();
    private readonly SemaphoreSlim _warming = new(1, 1);
    private Task _warm = Task.CompletedTask;
    // Written notes wait here for the writes after them (ADR 0102), then go to their route's queue.
    private readonly Debouncer<(string Vault, VaultPath Path), UnlockedVault> _written;

    /// <summary>How long a written note waits for more writes before it is queued (ADR 0102): writes come in bursts (an
    /// editor saves within a second of each pause, an agent writes a note in several steps), and each embedding of a
    /// note that is still being written is spent. <see cref="WriteCeiling"/> bounds it for a note written without pause.</summary>
    public static readonly TimeSpan WriteQuiet = TimeSpan.FromSeconds(20);

    /// <summary>The longest a written note waits before it is queued, however often it is written meanwhile.</summary>
    public static readonly TimeSpan WriteCeiling = TimeSpan.FromMinutes(2);

    /// <param name="analyses">Where the text of PDFs is read from; without it, PDFs aren't indexed.</param>
    /// <param name="tokenizer">What bounds the chunks; without it, the fallback bound.</param>
    /// <param name="page">The page's search-by-meaning settings: whenever they change, every open vault catches up, so a
    /// connection that starts serving indexes its vaults without an unlock (and one that stops leaves them as they are), and
    /// a vault whose settings weren't read at its unlock is resolved.</param>
    /// <param name="usage">Where the tokens the page's server keys spend are counted (<see cref="ChargeAsync"/>); without it,
    /// nothing is, and nothing is limited (<see cref="EmbeddingLimits"/>).</param>
    public SearchIndex(
        VaultCatalog catalog, EmbeddingProviders providers, ILogger<SearchIndex> log, PdfAnalyses? analyses = null, ChunkTokenizer? tokenizer = null,
        TimeProvider? time = null, EmbeddingsAccess? page = null, ProviderUsage? usage = null)
    {
        (_catalog, _providers, _log, _analyses, _tokenizer, _usage) = (catalog, providers, log, analyses, tokenizer, usage);
        _time = time ?? TimeProvider.System;
        if (page is not null && usage is not null) _limits = new EmbeddingLimits(page, usage, _time);
        _written = new(WriteQuiet, WriteCeiling, _time, (key, vault) =>
        {
            try
            {
                Enqueue(vault, [key.Path]);
            }
            catch (Exception e)
            {
                _log.LogError("Queueing a written note of vault {VaultId} failed: {Message}", key.Vault, e.Message);
            }
        });
        // A queue per provider: one that is down or still loading holds up its own vaults only.
        foreach (var provider in providers.All) Queue(provider);
        catalog.Unlocked += CatchUp;
        if (page is not null)
        {
            page.Changed += () =>
            {
                foreach (var vault in catalog.OpenVaults)
                {
                    // One whose settings weren't read at its unlock is resolved now, which catches it up (Unlocked).
                    if (vault.EmbeddingsUnread) _ = catalog.ResolveUnreadAsync(vault, _stopping.Token);
                    else CatchUp(vault);
                }
            };
        }
        if (analyses is not null) analyses.Stored += OnAnalysed;
    }

    public EmbeddingProviders Providers => _providers;

    /// <summary>
    /// Counts the <paramref name="tokens"/> a server key of the page spent (<see cref="EmbeddingProvider.Charged"/>) for
    /// <paramref name="owner"/>, the vault's owner, and for everyone; for everyone only without an owner. Nothing here
    /// refuses (<see cref="HoldAsync"/> does, before a note), and a count that fails is logged and dropped: counting never
    /// stops embedding.
    /// </summary>
    internal async Task ChargeAsync(EmbeddingProvider provider, string? owner, long tokens, CancellationToken ct)
    {
        if (!provider.Charged || _usage is null) return;
        try
        {
            await _usage.AddAsync(owner, Kumbu.Server.Providers.Capabilities.Embeddings, tokens, ct);
        }
        catch (Exception e)
        {
            _log.LogWarning("Counting {Tokens} tokens of semantic search failed: {Error}", tokens, e.GetType().Name);
        }
    }

    /// <summary>The bound chunks are made with (<see cref="ChunkTokenizer.Bound"/>).</summary>
    public ChunkBound Bound => _tokenizer?.Bound ?? ChunkBound.Fallback;

    /// <summary>Whether the bound is final; until then, a semantic search is getting ready.</summary>
    public bool TokenizerSettled => _tokenizer?.Settled ?? true;

    /// <summary>How many notes and PDFs wait to be indexed or are being indexed, in all vaults, those whose writes
    /// are still settling included.</summary>
    public int Queued => _queued.Count + Volatile.Read(ref _busy) + _written.Count;

    /// <summary>How many of the vault's notes and PDFs wait to be indexed by its provider now: while it is embedded
    /// anew, after a switch of model, the count of what is left (the one being indexed not counted).</summary>
    public int QueuedIn(UnlockedVault vault) =>
        _queuedPerVault.TryGetValue((_providers.RouteOf(vault), vault.Id), out var n) ? n : 0;

    /// <summary>Since when the vault's provider doesn't answer the index; null while it does.</summary>
    internal DateTimeOffset? UnansweredSince(UnlockedVault vault) => _unanswered.TryGetValue(_providers.RouteOf(vault), out var since) ? since : null;

    /// <summary>The vault's note or PDF its provider's queue is indexing now, if any.</summary>
    internal VaultPath? IndexingIn(UnlockedVault vault) =>
        _indexing.TryGetValue(_providers.RouteOf(vault), out var now) && now.Vault == vault.Id ? now.Path : null;

    /// <summary>The vault's notes and PDFs that wait (<see cref="QueuedIn"/>), as they are served.</summary>
    internal IReadOnlyList<VaultPath> QueueIn(UnlockedVault vault) =>
        _queues.TryGetValue(_providers.RouteOf(vault), out var queue) ? queue.Waiting(vault) : [];

    /// <summary>The vault's notes and PDFs just written that aren't queued yet (<see cref="Written"/>), nor waiting there from before.</summary>
    internal IReadOnlyList<VaultPath> SettlingIn(UnlockedVault vault)
    {
        var route = _providers.RouteOf(vault);
        return [.. _written.Waiting(k => k.Vault == vault.Id && !_queued.ContainsKey((route, k.Vault, k.Path))).Select(k => k.Path)];
    }

    /// <summary>The notes and PDFs of the vault the index holds once nothing waits.</summary>
    internal IEnumerable<VaultPath> IndexableIn(UnlockedVault vault) => vault.Notes.Keys.Concat(Pdfs(vault).Select(p => p.Path));

    /// <summary>The vault's notes and PDFs whose last attempt failed at their current version (<see cref="HasFailed"/>).</summary>
    internal IReadOnlyList<VaultPath> FailedIn(UnlockedVault vault) =>
        [.. _failed.Keys.Where(k => k.Vault == vault.Id && HasFailed(vault, k.Path)).Select(k => k.Path)];

    /// <summary>Queues anew what failed (<see cref="FailedIn"/>).</summary>
    internal void RetryFailed(UnlockedVault vault)
    {
        var failed = FailedIn(vault);
        foreach (var path in failed) _failed.TryRemove((vault.Id, path), out _);
        Enqueue(vault, failed);
    }

    /// <summary>Whose turn, rate and hold a vault's notes share: its owner's, over all her vaults; a vault without an owner,
    /// the dev token's, has its own.</summary>
    internal static string Account(UnlockedVault vault) => vault.Owner is { } id ? "user:" + id : "vault:" + vault.Id;

    /// <summary>Why the vault's owner may not send texts to its provider now, and until when; null when she may, and always
    /// for a provider that isn't a server key of the page. A drive's run asks before it reads a file.</summary>
    internal async Task<EmbeddingHold?> HoldAsync(UnlockedVault vault, CancellationToken ct) =>
        _limits is not null && _providers.Resolve(vault) is { Charged: true } ? await _limits.AskAsync(Account(vault), vault.Owner, ct) : null;

    /// <summary>Why the notes of the vault that are left (<see cref="QueuedIn"/>) wait, while its owner's budget or rate holds
    /// them; null while none is left, or nothing holds them.</summary>
    public EmbeddingHold? HeldIn(UnlockedVault vault) =>
        QueuedIn(vault) > 0 && _queues.TryGetValue(_providers.RouteOf(vault), out var queue) && queue.HoldOf(Account(vault)) is { Why: not EmbeddingHoldReason.Unread } hold
            ? hold : null;

    /// <summary>Notes and PDFs just written: each is queued once no write of it came for <see cref="WriteQuiet"/>, or
    /// <see cref="WriteCeiling"/> after the first. A lock or restart meanwhile loses nothing: the next unlock catches up.</summary>
    public void Written(UnlockedVault vault, IEnumerable<VaultPath> paths)
    {
        foreach (var path in paths) _written.Touch((vault.Id, path), vault);
    }

    /// <summary>Queues what waits for its writes to settle now (tests).</summary>
    internal void Settle() => _written.Flush();

    /// <summary>Queues notes to be indexed by the vault's provider. While it is off, its queue just waits; it holds
    /// each note once, however often it is written; one that waits for its owner's hold is looked at anew at once, as it may
    /// cost nothing now (deleted, or back as it was). A vault whose provider isn't configured isn't indexed.</summary>
    public void Enqueue(UnlockedVault vault, IEnumerable<VaultPath> paths) => Enqueue(vault, paths, parkedToo: true);

    private void Enqueue(UnlockedVault vault, IEnumerable<VaultPath> paths, bool parkedToo)
    {
        if (_providers.Resolve(vault) is not { } provider) return;
        var queue = Queue(provider);
        foreach (var path in paths)
        {
            // Under the queue's lock, as Park is: a note that is parked at this moment is seen either here or there.
            lock (queue)
            {
                if (_queued.TryAdd((provider.Name, vault.Id, path), 0)) _queuedPerVault.AddOrUpdate((provider.Name, vault.Id), 1, (_, n) => n + 1);
                else if (!parkedToo || !queue.Unpark(vault, path)) continue;
                queue.Add(vault, path);
            }
        }
    }

    /// <summary>A note whose owner is held waits beside the queue (<see cref="OwnerQueue"/>), unless it was queued again
    /// meanwhile. As the hold is renewed, her waiting notes of vaults locked meanwhile, or not indexed any more, go, and with them the
    /// unlocked vault each refers to: a hold may last a month, and a locked vault's key must not stay in memory for it.
    /// The next unlock queues them again; where that was already, its catch-up passed them over as queued, so they are queued
    /// for the vault as it is open now.</summary>
    private void Park(string route, OwnerQueue queue, UnlockedVault vault, VaultPath path, EmbeddingHold hold)
    {
        IReadOnlyList<(UnlockedVault Vault, VaultPath Path)> dropped;
        lock (queue)
        {
            var waits = _queued.TryAdd((route, vault.Id, path), 0);
            if (waits) _queuedPerVault.AddOrUpdate((route, vault.Id), 1, (_, n) => n + 1);
            dropped = queue.Hold(vault, waits ? path : null, hold, _time.GetUtcNow(), v => _catalog.IsOpen(v) && !_catalog.OwnerInactive(v.Id));
            foreach (var gone in dropped)
            {
                if (_queued.TryRemove((route, gone.Vault.Id, gone.Path), out _)) _queuedPerVault.AddOrUpdate((route, gone.Vault.Id), 0, (_, n) => n - 1);
            }
        }

        // Outside the lock: the vault may be on another route by now.
        foreach (var gone in dropped)
        {
            if (_catalog.Current(gone.Vault.Id) is { } current && !ReferenceEquals(current, gone.Vault)) Enqueue(current, [gone.Path]);
        }
    }

    /// <summary>The queue of <paramref name="provider"/>'s route, made and, once the index runs, started on first use.</summary>
    private OwnerQueue Queue(EmbeddingProvider provider)
    {
        if (_queues.TryGetValue(provider.Name, out var queue)) return queue;
        lock (_runs)
        {
            if (_queues.TryGetValue(provider.Name, out queue)) return queue;
            queue = new OwnerQueue(_time);
            _queues[provider.Name] = queue;
            if (_running is { } token) _runs.Add(RunAsync(provider, queue, token));
            _routes[provider.Name] = provider;
            return queue;
        }
    }

    /// <summary>Queues what a search found stale, but not a note or PDF whose last attempt at its current version, under
    /// the current scheme, failed: each search would send it to the provider again. A write (a new version), another
    /// scheme or the next unlock tries it again. One that waits for its owner's hold goes on waiting.</summary>
    public void Requeue(UnlockedVault vault, IEnumerable<VaultPath> paths) => Enqueue(vault, paths.Where(p => !HasFailed(vault, p)), parkedToo: false);

    internal bool HasFailed(UnlockedVault vault, VaultPath path) =>
        _failed.TryGetValue((vault.Id, path), out var failed) && failed == (CurrentVersion(vault, path), Bound.Scheme);

    internal void NoteFailed(UnlockedVault vault, VaultPath path)
    {
        if (CurrentVersion(vault, path) is { } version) _failed[(vault.Id, path)] = (version, Bound.Scheme);
    }

    private static string? CurrentVersion(UnlockedVault vault, VaultPath path) =>
        vault.Notes.TryGetValue(path, out var entry) ? entry.Note.Version
        : vault.Attachments.TryGetValue(path, out var file) ? file.Attachment.Current.Version
        : null;

    /// <summary>Every note whose current version has no embeddings of the vault's model, and every embedding whose
    /// note is gone. Embeddings of another model count as missing: after a switch (of the internal model, or of the
    /// vault's provider), the vault is embedded again; so do those of another chunking scheme, which are chunked anew
    /// (an update of the chunking, or the tokenizer settling). PDFs likewise; one without an analysis yet is looked at and
    /// left (its analysis queues it when it is stored), which costs a read of its analysis header at every unlock,
    /// also while no sidecar is configured.</summary>
    public void CatchUp(UnlockedVault vault)
    {
        // A drive holds no notes: its embeddings follow its listing, which the drive indexer keeps (DriveIndexer).
        if (vault.Kind == VaultKinds.WebDav) return;
        Warm(vault);
        // Compared with the fallback, every note stored under the tokenizer would look stale; ExecuteAsync catches up
        // every open vault once the bound has settled.
        if (!TokenizerSettled) return;
        foreach (var key in _failed.Keys.Where(k => k.Vault == vault.Id)) _failed.TryRemove(key, out _);
        if (_providers.Resolve(vault) is not { } provider)
        {
            // Not read at its unlock: the catalog logged why, and resolves it once the page reads again.
            if (vault.EmbeddingsUnread) return;
            _log.LogWarning("Vault {VaultId} uses the embedding provider {Provider}, which isn't configured; it isn't indexed", vault.Id, vault.EmbeddingProvider);
            return;
        }

        var model = provider.Driver.ModelKey;
        var (notes, embeddings) = (vault.Notes, vault.Embeddings);
        var pdfs = Pdfs(vault).ToDictionary(p => p.Path, p => p.State.Version);
        var otherModel = embeddings.Where(e => e.Value.Model != model && (notes.ContainsKey(e.Key) || pdfs.ContainsKey(e.Key))).ToList();
        if (otherModel.Count > 0)
        {
            var pdfCount = otherModel.Count(e => pdfs.ContainsKey(e.Key));
            _log.LogInformation("Vault {VaultId}: {Count} {Notes} and {PdfCount} {Pdfs} to embed with {New} (were {Old})",
                vault.Id, otherModel.Count - pdfCount, otherModel.Count - pdfCount == 1 ? "note" : "notes", pdfCount, pdfCount == 1 ? "PDF" : "PDFs", model,
                string.Join(", ", otherModel.Select(e => e.Value.Model).Distinct().Order(StringComparer.Ordinal)));
        }

        var otherScheme = embeddings.Count(e => e.Value.Model == model && e.Value.Scheme != Bound.Scheme && (notes.ContainsKey(e.Key) || pdfs.ContainsKey(e.Key)));
        if (otherScheme > 0)
        {
            _log.LogInformation("Vault {VaultId}: {Count} notes and PDFs to chunk anew under {Scheme}", vault.Id, otherScheme, Bound.Scheme);
        }

        Enqueue(vault, notes.Where(n => !IsCurrent(embeddings.GetValueOrDefault(n.Key), ArticleNote.FullVersion(n.Value.Note), provider.Driver, semantic: vault.Semantic)).Select(n => n.Key)
            .Concat(pdfs.Where(p => !IsCurrent(embeddings.GetValueOrDefault(p.Key), p.Value, provider.Driver, pdf: true)).Select(p => p.Key))
            .Concat(embeddings.Keys.Where(p => !notes.ContainsKey(p) && !pdfs.ContainsKey(p))));
    }

    /// <summary>The latest warm-up, for tests.</summary>
    public Task Warming => Volatile.Read(ref _warm);

    /// <summary>
    /// Splits every note of the vault in the background, one after the other, so that the first search after the unlock
    /// finds the chunks at hand (<see cref="Chunker.Split"/> keeps them by content). Only once the bound has settled:
    /// <see cref="ExecuteAsync"/> catches up every open vault again then. One vault at a time, stopped with the index.
    /// </summary>
    private void Warm(UnlockedVault vault)
    {
        if (!TokenizerSettled) return;
        var bound = Bound;
        var token = _stopping.Token;
        var warm = Task.Run(async () =>
        {
            await _warming.WaitAsync(token);
            try
            {
                foreach (var (path, entry) in vault.Notes)
                {
                    // A vault that was locked, deleted or re-keyed meanwhile isn't searched any more.
                    if (token.IsCancellationRequested || !ReferenceEquals(_catalog.Current(vault.Id), vault)) return;
                    var note = new Note(path, entry.Note.Content);
                    if (!Chunker.IsSplit(note, bound)) Chunker.Split(note, bound);
                    await Task.Yield();
                }
            }
            finally
            {
                _warming.Release();
            }
        }, token);
        _ = warm.ContinueWith(t => _log.LogWarning("Splitting the notes of vault {VaultId} ahead of a search failed: {Message}", vault.Id, t.Exception!.GetBaseException().Message),
            CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
        Volatile.Write(ref _warm, warm);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await _stopping.CancelAsync();
        await base.StopAsync(cancellationToken);
    }

    /// <summary>The paths whose current state is a PDF, if PDFs are indexed.</summary>
    private IEnumerable<(VaultPath Path, AttachmentState State)> Pdfs(UnlockedVault vault) =>
        _analyses is null ? [] : vault.Attachments.Where(a => AttachmentFormat.IsPdf(a.Value.Attachment.Current)).Select(a => (a.Key, a.Value.Attachment.Current));

    /// <summary>A stored analysis queues every path of the vault whose PDF has that blob.</summary>
    private void OnAnalysed(UnlockedVault vault, byte[] blobId)
    {
        var current = _catalog.Current(vault.Id) ?? vault;
        Enqueue(current, Pdfs(current)
            .Where(p => EncryptedNoteStore.TryParseBlobId(p.State.BlobId, out var id) && id.AsSpan().SequenceEqual(blobId))
            .Select(p => p.Path));
    }

    /// <summary>Embedded by this model, at this version, chunked under the current scheme, and with vectors of the length
    /// the model gives now: under one key a provider's model can change its output length (no Dimensions configured),
    /// and such vectors don't compare. A note's embeddings stored before there were property vectors aren't current, so
    /// the catch-up embeds its properties once (its chunks' vectors are reused), and so are a note's embedded under
    /// another list of the vault's semantic properties (<paramref name="semantic"/>, ADR 0054); a PDF has no properties.</summary>
    private bool IsCurrent(NoteEmbeddings? embeddings, string version, IEmbeddingDriver driver, bool pdf = false, IReadOnlyList<string>? semantic = null) =>
        embeddings?.Model == driver.ModelKey && embeddings.Version == version && embeddings.Scheme == Bound.Scheme
        && (pdf || (embeddings.Properties is not null && embeddings.EmbeddedUnder(semantic!)))
        && embeddings.Chunks.All(c => FitsLength(c.Vector, driver)) && (embeddings.Properties ?? []).All(p => FitsLength(p.Vector, driver));

    /// <summary>A length of 0 is a remote model that hasn't answered yet: then any length fits.</summary>
    private static bool FitsLength(float[] vector, IEmbeddingDriver driver) => driver.Dimensions == 0 || vector.Length == driver.Dimensions;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (_tokenizer is not null)
        {
            // A vault unlocked before the bound settled was compared with the unsettled one.
            await _tokenizer.WhenSettledAsync(stoppingToken);
            foreach (var vault in _catalog.OpenVaults) CatchUp(vault);
        }

        Task[] runs;
        lock (_runs)
        {
            _running = stoppingToken;
            _runs.AddRange(_routes.Values.Select(p => RunAsync(p, _queues[p.Name], stoppingToken)));
            runs = [.. _runs];
        }

        // The configured providers' queues run until the stop; a key's queue made later starts on its own (Queue) and
        // stops with the same token.
        await Task.WhenAll(runs);
    }

    private async Task RunAsync(EmbeddingProvider provider, OwnerQueue queue, CancellationToken stoppingToken)
    {
        await provider.Driver.WhenReadyAsync(stoppingToken);
        while (true)
        {
            var (vault, path) = await queue.TakeAsync(stoppingToken);
            // Off the queue before indexing: a write meanwhile queues the note again, so it isn't missed.
            Interlocked.Increment(ref _busy);
            _indexing[provider.Name] = (vault.Id, path);
            if (_queued.TryRemove((provider.Name, vault.Id, path), out _)) _queuedPerVault.AddOrUpdate((provider.Name, vault.Id), 0, (_, n) => n - 1);
            try
            {
                // The owner switched the vault to another provider or key since: that one's queue has the note.
                if (_providers.RouteOf(vault) == provider.Name) await IndexAsync(vault, path, stoppingToken);
                _failed.TryRemove((vault.Id, path), out _);
            }
            catch (EmbeddingUnavailableException e) when (e.ProviderDown)
            {
                // Not this note's fault: it waits in the queue until the provider is back.
                _indexing.TryRemove(provider.Name, out _);
                Enqueue(vault, [path]);
                await provider.Driver.WhenReadyAsync(stoppingToken);
            }
            catch (EmbeddingHeldException e)
            {
                Park(provider.Name, queue, vault, path, e.Hold);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                // The next write or unlock tries again; one bad note must not stop the index.
                _log.LogError("Indexing a note of vault {VaultId} failed: {Message}", vault.Id, e.Message);
                NoteFailed(vault, path);
            }
            finally
            {
                _indexing.TryRemove(provider.Name, out _);
                Interlocked.Decrement(ref _busy);
            }
        }
    }

    /// <summary>Brings one note's or PDF's embeddings up to its current version with the vault's provider, or removes
    /// them if it is gone.</summary>
    public async Task IndexAsync(UnlockedVault vault, VaultPath path, CancellationToken ct)
    {
        // Not even waiting during a re-keying run: it holds the gate until its finish. A drive's files are the drive
        // indexer's (EmbedTextAsync), which this loop would take for notes gone.
        if (vault.Kind == VaultKinds.WebDav || !MayIndex(vault, path)) return;
        await vault.IndexGate.WaitAsync(ct);
        try
        {
            // An upsert now would bring back an embedding of a vault that is gone, or seal one under a vault key
            // that a re-keying replaced.
            if (!MayIndex(vault, path)) return;
            var filter = Builders<SealedDocument>.Filter.Eq(d => d.Vault, vault.Id) & Builders<SealedDocument>.Filter.Eq(d => d.PathId, vault.PathId(path));
            var isNote = vault.Notes.TryGetValue(path, out var entry);
            var pdf = !isNote && _analyses is not null && vault.Attachments.TryGetValue(path, out var file) && AttachmentFormat.IsPdf(file.Attachment.Current) ? file.Attachment.Current : null;
            if (!isNote && pdf is null)
            {
                await RemoveAsync(vault, path, filter, ct);
                return;
            }

            if (_providers.Resolve(vault) is not { Driver: { } driver } configured) return;
            if (pdf is not null)
            {
                await IndexPdfAsync(vault, path, filter, configured, pdf, ct);
                return;
            }

            var note = entry.Note;
            var semantic = vault.Semantic;
            var version = ArticleNote.FullVersion(note);
            if (IsCurrent(vault.Embeddings.GetValueOrDefault(path), version, driver, semantic: semantic)) return;
            var bound = Bound;
            // A Wikipedia article's other stored languages beside its shown text, so that it is found in each (mount vaults
            // design §5.5); its properties only as shown.
            var alternates = note.Source is { } source
                ? ArticleNote.Alternates(source).SelectMany(a => Chunker.Split(new Note(path, a.Text), bound).Select(c => (c.StartLine, c.Part, c.EmbeddingText, (string?)a.Language)))
                : [];
            await EmbedAsync(vault, path, filter, configured, version,
                [.. Chunker.Split(new Note(path, note.Content), bound).Select(c => (c.StartLine, c.Part, c.EmbeddingText, (string?)null)), .. alternates],
                PropertyTexts.Of(path, note.Content, bound, semantic), ct, semantic);
        }
        finally
        {
            vault.IndexGate.Release();
        }
    }

    /// <summary>Drops the embeddings of <paramref name="paths"/> at once: a drive's folders unpicked (the WebDAV drives
    /// design §3.3), whose files the vault never held as notes.</summary>
    public async Task ForgetAsync(UnlockedVault vault, IReadOnlyCollection<VaultPath> paths, CancellationToken ct)
    {
        if (paths.Count == 0) return;
        await vault.IndexGate.WaitAsync(ct);
        try
        {
            var gone = paths.Where(vault.Embeddings.ContainsKey).ToList();
            if (gone.Count == 0) return;
            var f = Builders<SealedDocument>.Filter;
            await _catalog.Embeddings.DeleteManyAsync(f.Eq(d => d.Vault, vault.Id) & f.In(d => d.PathId, gone.Select(vault.PathId)), ct);
            vault.Embeddings = vault.Embeddings.RemoveRange(gone);
        }
        finally
        {
            vault.IndexGate.Release();
        }
    }

    /// <summary>Whether the path's embeddings are of <paramref name="version"/>, by the vault's model and under the current
    /// scheme: a drive's file that is, isn't read again (the WebDAV drives design §5).</summary>
    internal bool IsEmbedded(UnlockedVault vault, VaultPath path, string version) =>
        _providers.Resolve(vault) is { Driver: { } driver } && IsCurrent(vault.Embeddings.GetValueOrDefault(path), version, driver, pdf: true);

    /// <summary>
    /// Embeds a drive file's chunks (start line or page, part, the text to embed) as the path's embeddings at
    /// <paramref name="version"/>, as a note's are (vectors reused by the hash of their text), without properties; under
    /// the vault's index gate, and not while the vault may not be indexed. The text isn't kept (the WebDAV drives design §4).
    /// It never refuses for a limit: the drive's run asked before it read the file (<see cref="HoldAsync"/>).
    /// </summary>
    internal async Task EmbedTextAsync(UnlockedVault vault, VaultPath path, string version, IReadOnlyList<(int StartLine, int Part, string Text)> chunks, CancellationToken ct)
    {
        if (!_catalog.MayIndex(vault)) return;
        await vault.IndexGate.WaitAsync(ct);
        try
        {
            if (!_catalog.MayIndex(vault) || _providers.Resolve(vault) is not { } configured) return;
            var filter = Builders<SealedDocument>.Filter.Eq(d => d.Vault, vault.Id) & Builders<SealedDocument>.Filter.Eq(d => d.PathId, vault.PathId(path));
            await EmbedAsync(vault, path, filter, configured, version, [.. chunks.Select(c => (c.StartLine, c.Part, c.Text, (string?)null))], [], ct, mayHold: false);
        }
        finally
        {
            vault.IndexGate.Release();
        }
    }

    private async Task RemoveAsync(UnlockedVault vault, VaultPath path, FilterDefinition<SealedDocument> filter, CancellationToken ct)
    {
        if (vault.Embeddings.TryGetValue(path, out var stored))
        {
            await _catalog.Embeddings.DeleteOneAsync(filter, ct);
            Drop(vault, stored, null);
        }

        vault.Embeddings = vault.Embeddings.Remove(path);
    }

    /// <summary>Keeps the vectors of <paramref name="old"/> that <paramref name="next"/> doesn't hold for a while
    /// (<see cref="UnlockedVault.DroppedFor"/>).</summary>
    private void Drop(UnlockedVault vault, NoteEmbeddings old, NoteEmbeddings? next)
    {
        var now = _time.GetUtcNow();
        var kept = next is not null && next.Model == old.Model ? VectorsOf(next).Select(v => v.Hash).ToHashSet(StringComparer.Ordinal) : [];
        foreach (var (hash, vector) in VectorsOf(old))
        {
            if (kept.Add(hash)) vault.Drop(old.Model, hash, vector, now);
        }
    }

    private static IEnumerable<(string Hash, float[] Vector)> VectorsOf(NoteEmbeddings e) =>
        e.Chunks.Select(c => (c.Hash, c.Vector)).Concat((e.Properties ?? []).Select(p => (p.Hash, p.Vector)));

    private async Task StoreAsync(UnlockedVault vault, VaultPath path, FilterDefinition<SealedDocument> filter, NoteEmbeddings embeddings, CancellationToken ct)
    {
        await _catalog.Embeddings.UpdateOneAsync(
            filter,
            Builders<SealedDocument>.Update
                .Set(d => d.Blob, vault.SealEmbeddings(path, embeddings))
                .SetOnInsert(d => d.Vault, vault.Id)
                .SetOnInsert(d => d.PathId, vault.PathId(path)),
            new UpdateOptions { IsUpsert = true },
            ct);
        if (vault.Embeddings.TryGetValue(path, out var old)) Drop(vault, old, embeddings);
        vault.Embeddings = vault.Embeddings.SetItem(path, embeddings);
    }

    /// <summary>
    /// A PDF's pages with text, each split into chunks within the bound (<see cref="Chunker.SplitPage"/>): its file
    /// name and page number as context, then a part of the page's text, none of it cut off. Read again whenever the
    /// PDF is queued, so a new analysis of the same version is seen; nothing is embedded if the pages are as before.
    /// A PDF whose analysis failed, or that has no text (a scan), gets embeddings without chunks: it counts as indexed.
    /// Without an analysis yet, the pages of an older version go: their text is no longer what the PDF holds.
    /// </summary>
    private async Task IndexPdfAsync(UnlockedVault vault, VaultPath path, FilterDefinition<SealedDocument> filter, EmbeddingProvider configured, AttachmentState state, CancellationToken ct)
    {
        if (!EncryptedNoteStore.TryParseBlobId(state.BlobId, out var blobId)) return;
        var texts = await _analyses!.SearchTextAsync(vault, blobId, ct);
        if (texts is null)
        {
            if (vault.Embeddings.GetValueOrDefault(path) is { } older && older.Version != state.Version && MayIndex(vault, path)) await RemoveAsync(vault, path, filter, ct);
            return;
        }

        var title = Chunker.PdfTitle(path);
        var bound = Bound;
        await EmbedAsync(vault, path, filter, configured, state.Version,
            [.. texts.SelectMany((text, i) => Chunker.SplitPage(title, i + 1, text, bound).Select(c => (i + 1, c.Part, c.EmbeddingText, (string?)null)))], [],
            ct);
    }

    /// <summary>The scheme of a PDF's embeddings made from an earlier analysis of the same file (no chunker's).</summary>
    private const string Outdated = "outdated";

    /// <summary>Embeds the chunks (start line or page, part, the text to embed, and an article's other language or null)
    /// and the properties (name and the text to embed) and stores them as the path's embeddings at <paramref name="version"/>
    /// under the current scheme; under the vault's index gate. Throws <see cref="EmbeddingHeldException"/>, nothing sent, where
    /// texts would have to be sent while the owner is held (unless not <paramref name="mayHold"/>); what is known of the
    /// path's text from elsewhere is stored with it first, still as of an earlier version.</summary>
    private async Task EmbedAsync(
        UnlockedVault vault, VaultPath path, FilterDefinition<SealedDocument> filter, EmbeddingProvider configured, string version,
        IReadOnlyList<(int StartLine, int Part, string Text, string? Lang)> chunks, IReadOnlyList<(string Name, string Text)> properties, CancellationToken ct,
        IReadOnlyList<string>? semantic = null, bool mayHold = true)
    {
        var provider = configured.Name;
        var driver = configured.Driver;
        var kind = configured.External ? KumbuMetrics.ProviderKind.External : KumbuMetrics.ProviderKind.Internal;
        var model = driver.ModelKey;
        var scheme = Bound.Scheme;
        // The chunks' texts, then the properties'.
        var texts = chunks.Select(c => c.Text).Concat(properties.Select(p => p.Text)).ToList();
        var hashes = texts.Select(Hash).ToList();
        // A missing property list fails the comparison below, for a PDF as for a note, so the PDF's [] is stored once.
        if (vault.Embeddings.GetValueOrDefault(path) is { } stored && IsCurrent(stored, version, driver, pdf: true)
            && stored.Chunks.Select(c => (c.StartLine, c.Part, c.Hash, c.Lang)).SequenceEqual(chunks.Select((c, i) => (c.StartLine, c.Part, hashes[i], c.Lang)))
            && stored.Properties is { } had && had.Select(p => (p.Name, p.Hash)).SequenceEqual(properties.Select((p, i) => (p.Name, hashes[chunks.Count + i])))
            && (semantic is null || stored.EmbeddedUnder(semantic)))
        {
            return;
        }

        // Vectors are reused by the hash of their text, but only the current model's: the same text gives
        // another vector under another model. Under another scheme it gives the same, so chunking anew keeps them.
        var wanted = hashes.ToHashSet(StringComparer.Ordinal);
        var known = vault.Embeddings.Values.Where(e => e.Model == model).SelectMany(VectorsOf)
            .Concat(vault.DroppedVectors(_time.GetUtcNow()).Where(d => d.Model == model).Select(d => (d.Hash, d.Vector)))
            .Where(v => wanted.Contains(v.Hash) && FitsLength(v.Vector, driver)).GroupBy(v => v.Hash).ToDictionary(g => g.Key, g => g.First().Vector);
        var missing = Enumerable.Range(0, texts.Count).Where(i => !known.ContainsKey(hashes[i])).DistinctBy(i => hashes[i]).ToList();
        // Once per note, and only where something would be sent: what costs nothing never waits, and a note under way is finished.
        if (mayHold && missing.Count > 0 && await HoldAsync(vault, ct) is { } hold)
        {
            try
            {
                await KeepKnownAsync();
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                // The note waits all the same: at worst what was known is paid for again.
                _log.LogWarning("Vault {VaultId}: keeping the known vectors of a note that waits failed: {Error}", vault.Id, e.GetType().Name);
            }

            throw new EmbeddingHeldException(hold);
        }

        // The chunker keeps every text within the bound; a last check, counted afresh, so that a slip shows in the log.
        var over = Oversized(Bound, missing.Select(i => texts[i]));
        if (over > 0)
        {
            _log.LogWarning("Vault {VaultId}: {Count} chunks of {PathId} exceed the bound {Scheme}; embedded as they are", vault.Id, over, vault.PathId(path), scheme);
        }

        // A deletion or a re-keying of the vault cancels a call under way: it waits for this gate, and a provider
        // that hangs with retries would hold it up for minutes.
        using var embedding = CancellationTokenSource.CreateLinkedTokenSource(ct, _catalog.InterruptToken(vault.Id));
        foreach (var batch in missing.Chunk(Math.Max(1, driver.MaxBatch)))
        {
            // The owner may have switched the vault meanwhile (back to internal, say): nothing more goes to this
            // provider, and nothing it answered is kept. The catch-up of the switch embeds the note with the new one.
            // Nor does anything more of a vault being deleted or re-keyed.
            if (_providers.RouteOf(vault) != provider || !MayIndex(vault, path)) return;
            Embedded embedded;
            var started = Stopwatch.GetTimestamp();
            var asked = _time.GetUtcNow();
            try
            {
                embedded = await driver.EmbedCountedAsync([.. batch.Select(i => texts[i])], query: false, embedding.Token);
                _unanswered.TryRemove(provider, out _);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                // An interrupt (the vault is being deleted or re-keyed) is no failure; a cancellation neither token
                // asked for is the provider's own timeout.
                if (!embedding.Token.IsCancellationRequested) KumbuMetrics.EmbeddingFailed(kind);
                return;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                if (e is EmbeddingUnavailableException { ProviderDown: true }) _unanswered.TryAdd(provider, asked);
                else _unanswered.TryRemove(provider, out _);
                KumbuMetrics.EmbeddingFailed(kind);
                throw;
            }

            // Spent once answered, whether or not the vectors are kept: counted even if the call is cancelled now.
            await ChargeAsync(configured, vault.Owner, embedded.Tokens, CancellationToken.None);
            if (configured.Charged) _limits?.Spent(Account(vault), embedded.Tokens);
            var vectors = embedded.Vectors;
            for (var k = 0; k < batch.Length; k++) known[hashes[batch[k]]] = vectors[k];
            KumbuMetrics.EmbeddingBatchDone(kind, Stopwatch.GetElapsedTime(started));
        }

        var embeddings = new NoteEmbeddings(model, version, [.. chunks.Select((c, i) => new EmbeddedChunk(c.StartLine, hashes[i], known[hashes[i]], c.Part, c.Lang))], scheme,
            [.. properties.Select((p, i) => new EmbeddedProperty(p.Name, hashes[chunks.Count + i], known[hashes[chunks.Count + i]]))],
            semantic is null || semantic.SequenceEqual(PropertyTexts.Defaults, StringComparer.Ordinal) ? null : semantic);
        // Again: embedding takes seconds, and meanwhile the owner may have switched the vault's provider
        // or deleted the vault.
        if (_providers.RouteOf(vault) != provider) return;
        if (!MayIndex(vault, path)) return;
        await StoreAsync(vault, path, filter, embeddings, ct);

        // The hold may last weeks, and the note the text came from may lose it any moment: a moved note's, say. The path's
        // own vectors stay, but as of no version: going back to the text they were of must not make the others current.
        async Task KeepKnownAsync()
        {
            if (_providers.RouteOf(vault) != provider || !_catalog.MayIndex(vault)) return;
            var own = vault.Embeddings.GetValueOrDefault(path);
            // Another model's are kept as they are: its owner may switch back to it.
            if (own is not null && own.Model != model) return;
            if (own?.Version == version && semantic is null)
            {
                // A PDF analysed anew, whose file didn't change: marked, or the next unlock would take its old pages for
                // current. They are found meanwhile, as those of another scheme are.
                if (IsCurrent(own, version, driver, pdf: true)) await StoreAsync(vault, path, filter, own with { Scheme = Outdated }, ct);
                return;
            }

            var has = own is null ? [] : VectorsOf(own).Select(v => v.Hash).ToHashSet(StringComparer.Ordinal);
            var more = Enumerable.Range(0, texts.Count).Where(i => known.ContainsKey(hashes[i]) && !has.Contains(hashes[i])).ToList();
            if (more.Count == 0) return;
            var found = more.Where(i => i < chunks.Count).Select(i => new EmbeddedChunk(chunks[i].StartLine, hashes[i], known[hashes[i]], chunks[i].Part, chunks[i].Lang));
            var named = more.Where(i => i >= chunks.Count).Select(i => new EmbeddedProperty(properties[i - chunks.Count].Name, hashes[i], known[hashes[i]])).ToList();
            await StoreAsync(vault, path, filter, own is null
                ? new NoteEmbeddings(model, "", [.. found], scheme, named)
                : own with { Version = "", Chunks = [.. own.Chunks, .. found], Properties = own.Properties is { } p ? [.. p, .. named.Where(n => p.All(h => h.Name != n.Name))] : null }, ct);
        }
    }

    /// <summary>
    /// Whether <paramref name="vault"/> may be indexed now (<see cref="VaultCatalog.MayIndex"/>). If not, and another
    /// object of the vault is current (one made after a re-keying), the note goes to the queue again for that one:
    /// the queue holds a note once per vault, so the new object's catch-up skipped it while it waited here.
    /// </summary>
    private bool MayIndex(UnlockedVault vault, VaultPath path)
    {
        if (_catalog.MayIndex(vault)) return true;
        // Not the same object again: one that may not be indexed (its owner deactivated) would go round for ever.
        if (_catalog.Current(vault.Id) is { } current && !ReferenceEquals(current, vault)) Enqueue(current, [path]);
        return false;
    }

    /// <summary>Queues what waits for its writes to settle, and waits until nothing is queued but what a hold holds (tests).</summary>
    public async Task IdleAsync(TimeSpan timeout, CancellationToken ct)
    {
        Settle();
        var until = DateTime.UtcNow + timeout;
        while (Queued > _queues.Values.Sum(q => q.Held(_time.GetUtcNow())) && DateTime.UtcNow < until) await Task.Delay(50, ct);
    }

    /// <summary>How many of <paramref name="texts"/> don't fit <paramref name="bound"/> (<see cref="ChunkBound.Fits"/>).</summary>
    internal static int Oversized(ChunkBound bound, IEnumerable<string> texts) => texts.Count(t => !bound.Fits(t));

    internal static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..32];

    /// <summary>
    /// A route's queue: the notes of each owner in the order queued, the owners with notes waiting served in turn, one
    /// note each, so one owner's backlog holds up her own notes only. The owner is the account, not the vault: all her
    /// vaults share her turn. Served by the note, not by its chunks: a long note still holds the route for its length.
    /// While an owner is held (<see cref="EmbeddingLimits"/>), her notes that would cost something are parked: they are
    /// passed over until her hold is over, then come first, one each turn; the first refused renews the hold. Notes queued
    /// meanwhile are served all the same, as only looking at them tells whether they cost anything. Taken by one reader.
    /// </summary>
    private sealed class OwnerQueue(TimeProvider time)
    {
        private sealed class Line
        {
            public readonly Queue<(UnlockedVault Vault, VaultPath Path)> Fresh = new();
            public readonly LinkedList<(UnlockedVault Vault, VaultPath Path)> Parked = new();
            public readonly Dictionary<(string Vault, VaultPath Path), LinkedListNode<(UnlockedVault Vault, VaultPath Path)>> Places = [];
            public EmbeddingHold? Hold;

            public void Unpark(LinkedListNode<(UnlockedVault Vault, VaultPath Path)> place)
            {
                Places.Remove((place.Value.Vault.Id, place.Value.Path));
                Parked.Remove(place);
            }
        }

        private readonly Dictionary<string, Line> _byOwner = new(StringComparer.Ordinal);
        private readonly Queue<string> _turns = new();
        // Completed by whatever may give the reader something to take, or an earlier end of a hold to wait for.
        private TaskCompletionSource _changed = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public void Add(UnlockedVault vault, VaultPath path)
        {
            lock (this)
            {
                LineOf(vault).Fresh.Enqueue((vault, path));
                _changed.TrySetResult();
            }
        }

        /// <summary>Takes the note out of the parked ones; false if it isn't among them. The caller queues it anew.</summary>
        public bool Unpark(UnlockedVault vault, VaultPath path)
        {
            lock (this)
            {
                if (!_byOwner.TryGetValue(Account(vault), out var line) || !line.Places.TryGetValue((vault.Id, path), out var place)) return false;
                line.Unpark(place);
                return true;
            }
        }

        /// <summary>Holds the vault's owner, with the note parked unless null. When this starts or renews her hold, returns
        /// the parked notes whose vault <paramref name="indexed"/> refuses, taken out.</summary>
        public IReadOnlyList<(UnlockedVault Vault, VaultPath Path)> Hold(
            UnlockedVault vault, VaultPath? path, EmbeddingHold hold, DateTimeOffset now, Func<UnlockedVault, bool> indexed)
        {
            lock (this)
            {
                // Without a note to park and none waiting, there is nothing to hold.
                if (path is null && !_byOwner.ContainsKey(Account(vault))) return [];
                var line = LineOf(vault);
                var renewed = line.Hold is not { } old || old.Until <= now;
                // One under way isn't put off by the notes that come meanwhile: at its end a parked note is tried, and the
                // vaults locked since are let go.
                line.Hold = renewed || line.Hold!.Until > hold.Until ? hold : hold with { Until = line.Hold.Until };
                if (path is { } p) line.Places[(vault.Id, p)] = line.Parked.AddLast((vault, p));
                if (!renewed) return [];
                var may = line.Parked.Select(n => n.Vault).Distinct().ToDictionary(v => v, indexed);
                var gone = line.Parked.Where(n => !may[n.Vault]).ToList();
                foreach (var note in gone) line.Unpark(line.Places[(note.Vault.Id, note.Path)]);
                return gone;
            }
        }

        /// <summary>The vault's notes that wait, in the order they are served: parked ones come first once their hold is over.</summary>
        public IReadOnlyList<VaultPath> Waiting(UnlockedVault vault)
        {
            lock (this)
            {
                if (!_byOwner.TryGetValue(Account(vault), out var line)) return [];
                var held = line.Hold is { } hold && hold.Until > time.GetUtcNow();
                return [.. (held ? line.Fresh.Concat(line.Parked) : line.Parked.Concat(line.Fresh)).Where(n => n.Vault.Id == vault.Id).Select(n => n.Path)];
            }
        }

        /// <summary>What holds the owner's parked notes; null while none is parked.</summary>
        public EmbeddingHold? HoldOf(string owner)
        {
            lock (this) return _byOwner.TryGetValue(owner, out var line) && line.Parked.Count > 0 ? line.Hold : null;
        }

        /// <summary>How many notes are parked by a hold that isn't over at <paramref name="now"/>.</summary>
        public int Held(DateTimeOffset now)
        {
            lock (this) return _byOwner.Values.Where(l => l.Hold is { } hold && hold.Until > now).Sum(l => l.Parked.Count);
        }

        public async Task<(UnlockedVault Vault, VaultPath Path)> TakeAsync(CancellationToken ct)
        {
            while (true)
            {
                Task changed;
                DateTimeOffset? due;
                lock (this)
                {
                    if (Next(time.GetUtcNow(), out due) is { } next) return next;
                    if (_changed.Task.IsCompleted) _changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
                    changed = _changed.Task;
                }

                if (due is not { } end)
                {
                    await changed.WaitAsync(ct);
                    continue;
                }

                using var over = CancellationTokenSource.CreateLinkedTokenSource(ct);
                var wait = end - time.GetUtcNow();
                if (wait <= TimeSpan.Zero) continue;
                var delay = Task.Delay(wait, time, over.Token);
                // Looked at again once the timer runs: a clock moved on in between would make it late.
                if (time.GetUtcNow() < end) await Task.WhenAny(changed, delay);
                await over.CancelAsync();
                ct.ThrowIfCancellationRequested();
            }
        }

        /// <summary>The next note of the first owner in turn who has one to serve; else null, with the earliest end of a hold.</summary>
        private (UnlockedVault Vault, VaultPath Path)? Next(DateTimeOffset now, out DateTimeOffset? due)
        {
            due = null;
            for (var turns = _turns.Count; turns > 0; turns--)
            {
                var owner = _turns.Dequeue();
                var line = _byOwner[owner];
                (UnlockedVault Vault, VaultPath Path)? next = null;
                if (line.Parked.First is { } parked && (line.Hold is not { } hold || hold.Until <= now))
                {
                    next = parked.Value;
                    line.Unpark(parked);
                }
                else if (line.Fresh.TryDequeue(out var fresh)) next = fresh;
                else if (line.Parked.Count > 0 && (due is null || line.Hold!.Until < due)) due = line.Hold!.Until;

                if (line.Fresh.Count == 0 && line.Parked.Count == 0) _byOwner.Remove(owner);
                else _turns.Enqueue(owner);
                if (next is not null) return next;
            }

            return null;
        }

        private Line LineOf(UnlockedVault vault)
        {
            var owner = Account(vault);
            if (!_byOwner.TryGetValue(owner, out var line))
            {
                _byOwner[owner] = line = new();
                _turns.Enqueue(owner);
            }

            return line;
        }
    }

    public override void Dispose()
    {
        _catalog.Unlocked -= CatchUp;
        if (_analyses is not null) _analyses.Stored -= OnAnalysed;
        _written.Dispose();
        // Not disposed: a warm-up may still look at its token.
        _stopping.Cancel();
        base.Dispose();
    }
}
