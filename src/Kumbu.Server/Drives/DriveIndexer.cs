// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Search;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Drives;

/// <summary>
/// Keeps each open drive's listing, embeddings and link targets current (the WebDAV drives design §4, §5): every
/// <see cref="Interval"/>, at its unlock, for a file a read found changed (<see cref="DriveReader.FileChanged"/>), and for
/// folders newly picked (<see cref="DriveStore.PicksAdded"/>), whose first index keeps the drive open until it is done. A
/// check lists the picks (<see cref="DriveSync"/>), reads what changed once, embeds it and drops its text; files gone,
/// and whatever the index holds of a path the listing doesn't, leave the index. A locked drive isn't checked: its
/// credentials don't open without its key. Indexing stops at its owner's storage limit (<see cref="DriveStatus.OutOfSpace"/>);
/// a used-up budget that pauses indexing ends the run until a later check (<see cref="DriveStatus.Paused"/>), and a limit per
/// minute slows it down, in both cases before a file is read for nothing;
/// a refused password stops checking until it is replaced (<see cref="DriveStatus.Unauthorised"/>); a server that can't be
/// reached leaves everything as it was. The log names the vault's id, never a path, the address or a credential.
/// </summary>
public sealed class DriveIndexer : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(15);

    /// <summary>Files read and indexed at once per drive, per owner across her drives, and on the whole server: one
    /// person's slow servers can't hold every slot.</summary>
    public const int PerDrive = 2, PerOwner = 2, ServerWide = 8;

    /// <summary>Drives a turn of the timer checks at once: one slow server holds up one of them, not the others.</summary>
    public const int ChecksAtOnce = 4;

    /// <summary>How long a check (not a pick's first index) starts files to index; the rest waits for the next check, which
    /// takes up the files not indexed yet.</summary>
    public static readonly TimeSpan IndexingTime = TimeSpan.FromHours(1);

    /// <summary>What an embedding's vector takes when the model doesn't say its length.</summary>
    private const int UnknownDimensions = 1024;

    private readonly VaultCatalog _catalog;
    private readonly DriveStore _store;
    private readonly WebDavClient _client;
    private readonly SearchIndex _index;
    private readonly PdfAnalyses _analyses;
    private readonly StorageQuota _quota;
    private readonly TimeProvider _time;
    private readonly ILogger<DriveIndexer> _log;
    private readonly SemaphoreSlim _serverWide = new(ServerWide);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _byOwner = new(StringComparer.Ordinal);
    // One check of a drive at a time, by vault id.
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _checking = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<(string Vault, VaultPath Path), byte> _queued = new();
    private readonly CancellationTokenSource _stopping = new();
    // PDFs the sidecar couldn't take for now (away or busy), at which version, until when they wait, and after how many tries.
    private readonly ConcurrentDictionary<(string Vault, VaultPath Path), (string Version, DateTimeOffset Until, int Tries)> _waiting = new();
    // The index run of each drive under way: files done and in all.
    private readonly ConcurrentDictionary<string, RunProgress> _progress = new(StringComparer.Ordinal);

    // What the last run of a drive left for the next check, as its time was up or something went out of reach.
    private readonly ConcurrentDictionary<string, int> _left = new(StringComparer.Ordinal);

    /// <summary>The longest a PDF waits for a sidecar that was away or busy before it is read again.</summary>
    public static readonly TimeSpan LongestWait = TimeSpan.FromDays(1);

    /// <summary>An owner's storage room while index runs of her drives are under way, shared by them: figured once,
    /// before any of them added, and what each adds counted against it, so drives checked at once can't each fill it.</summary>
    private sealed class OwnerRoom(Task<long?> room)
    {
        public readonly Task<long?> Room = room;
        public long Spent;
        public int Runs;
    }

    private readonly Dictionary<string, OwnerRoom> _rooms = new(StringComparer.Ordinal);

    private sealed class RunProgress(List<KeyValuePair<VaultPath, DriveFile>> todo)
    {
        public readonly List<KeyValuePair<VaultPath, DriveFile>> Todo = todo;
        public readonly ConcurrentDictionary<VaultPath, byte> Now = new();
        public int Started;
        public int Done;
        /// <summary>It went through its files, whatever became of each; not where its time was up, or the server or the embedding
        /// provider went out of reach.</summary>
        public bool Through;
    }

    public DriveIndexer(
        VaultCatalog catalog, DriveStore store, DriveReader reader, WebDavClient client, SearchIndex index, PdfAnalyses analyses, StorageQuota quota,
        TimeProvider time, ILogger<DriveIndexer> log)
    {
        (_catalog, _store, _client, _index, _analyses, _quota, _time, _log) = (catalog, store, client, index, analyses, quota, time, log);
        reader.FileChanged += Queue;
        store.PicksAdded += (v, picks) =>
        {
            if (RunsOnItsOwn) Background(v, ct => IndexPicksAsync(v, picks, ct));
        };
        catalog.Unlocked += v =>
        {
            if (RunsOnItsOwn && v.Kind == VaultKinds.WebDav) Background(v, ct => CheckAsync(v, ct));
        };
    }

    /// <summary>Whether the timer, unlocks, picks and reads start checks by themselves; tests run them (<see cref="TurnAsync"/>).</summary>
    internal bool RunsOnItsOwn { get; set; } = true;

    /// <summary>The tests' way to a smaller <see cref="DriveSync.MaxChars"/>.</summary>
    internal long ListingChars { get; set; } = DriveSync.MaxChars;

    /// <summary>A file of <paramref name="v"/> that a read found changed or gone: indexed anew, or taken out of the index.</summary>
    public void Queue(UnlockedVault v, VaultPath path)
    {
        if (!RunsOnItsOwn || !_queued.TryAdd((v.Id, path), 0)) return;
        Background(v, async ct =>
        {
            _queued.TryRemove((v.Id, path), out _);
            await UnderCheckAsync(v, async (settings, ct2) =>
            {
                var status = await IndexAsync(v, settings, [path], null, null, ct2);
                await RemoveUnlistedAsync(v, ct2);
                // Found here, a refused password or a full storage shows as a check's would; nothing else of the settings changes.
                if (status != DriveStatus.Ok) await SaveAsync(v, settings, s => s with { Status = status }, ct2);
            }, ct);
        });
    }

    /// <summary>One change check of the drive: its picks listed anew, what changed indexed, what went taken out.</summary>
    public Task CheckAsync(UnlockedVault v, CancellationToken ct) => RunAsync(v, null, null, ct);

    /// <summary>The first index of <paramref name="folder"/>, a pick of the drive's: the drive stays open until it is done, or has to
    /// wait for its owner's tokens (<see cref="EmbeddingLimits"/>), which may take hours: from then on it locks as any other,
    /// and the check at its next unlock goes on.</summary>
    public Task IndexPickAsync(UnlockedVault v, string folder, CancellationToken ct) => IndexPicksAsync(v, [folder], ct);

    private async Task IndexPicksAsync(UnlockedVault v, IReadOnlyCollection<string> folders, CancellationToken ct)
    {
        using var hold = _catalog.KeepOpen(v);
        var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _ = held.Task.ContinueWith(_ => hold.Dispose(), CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
        await RunAsync(v, folders, held, ct);
    }

    /// <summary>The index run of the drive under way, if any: the files done and those it has to do (§5, "Indexing 312
    /// of 1,204").</summary>
    public DriveProgress? Progress(string vaultId) =>
        _progress.TryGetValue(vaultId, out var p) ? new DriveProgress(Volatile.Read(ref p.Done), p.Todo.Count) : null;

    /// <summary>How many files the drive's last run left for the next check: its time was up, or the server or
    /// the embedding provider went out of reach.</summary>
    internal int LeftFor(string vaultId) => _left.GetValueOrDefault(vaultId);

    /// <summary>The files of the index run under way: those being indexed, and those after them.</summary>
    internal (IReadOnlyList<VaultPath> Now, IReadOnlyList<VaultPath> Next) Files(string vaultId)
    {
        if (!_progress.TryGetValue(vaultId, out var p)) return ([], []);
        // In order, as Parallel.ForEachAsync takes them from the list one by one.
        return ([.. p.Now.Keys.OrderBy(f => f.Value, StringComparer.Ordinal)], [.. p.Todo.Skip(Volatile.Read(ref p.Started)).Select(f => f.Key)]);
    }

    /// <summary>A turn of the timer: a check of each drive open now, <see cref="ChecksAtOnce"/> at a time, but for one
    /// whose check is still under way; none is opened for it. A check that waits for its owner's tokens (<see
    /// cref="EmbeddingLimits"/>) gives its place in the turn away and goes on beside it: it may wait for most of an hour,
    /// and nobody else's drive waits with it.</summary>
    internal Task TurnAsync(CancellationToken ct)
    {
        var due = _catalog.OpenVaults.Where(v => v.Kind == VaultKinds.WebDav && ReferenceEquals(_catalog.Current(v.Id), v)
            && !(_checking.TryGetValue(v.Id, out var gate) && gate.CurrentCount == 0)).ToList();
        return Parallel.ForEachAsync(due, new ParallelOptions { MaxDegreeOfParallelism = ChecksAtOnce, CancellationToken = ct }, async (v, _) =>
        {
            var held = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var check = LoggedAsync(v, held);
            await await Task.WhenAny(check, held.Task);
        });

        // With the turn's token, not a check's own of the loop above, which ends with it.
        async Task LoggedAsync(UnlockedVault v, TaskCompletionSource held)
        {
            try
            {
                await RunAsync(v, null, held, ct);
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                _log.LogError("Drive {Vault}: the check failed: {Exception}", v.Id, e.GetType().Name);
            }
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!RunsOnItsOwn) return;
        using var timer = new PeriodicTimer(Interval, _time);
        while (await timer.WaitForNextTickAsync(stoppingToken)) await TurnAsync(stoppingToken);
    }

    public override async Task StopAsync(CancellationToken cancellationToken)
    {
        await _stopping.CancelAsync();
        await base.StopAsync(cancellationToken);
    }

    /// <summary>Runs <paramref name="work"/> in the background until the server stops; a failure is logged.</summary>
    private void Background(UnlockedVault v, Func<CancellationToken, Task> work)
    {
        var token = _stopping.Token;
        _ = Task.Run(async () =>
        {
            try
            {
                await work(token);
            }
            catch (Exception e) when (e is not OperationCanceledException || !token.IsCancellationRequested)
            {
                _log.LogError("Drive {Vault}: indexing failed: {Exception}", v.Id, e.GetType().Name);
            }
        }, CancellationToken.None);
    }

    /// <param name="held">Completed when the run first waits for its owner's tokens.</param>
    private Task RunAsync(UnlockedVault v, IReadOnlyCollection<string>? only, TaskCompletionSource? held, CancellationToken ct) => UnderCheckAsync(v, async (settings, ct2) =>
    {
        // No deadline in all: a large drive walked a folder at a time would never finish, as nothing of a listing cut off
        // is kept. Each request has its own, and a drive still listing holds up no other's check (TurnAsync).
        DriveSyncResult found;
        try
        {
            found = await DriveSync.ListAsync(_client, v, settings, only, ListingChars, _log, ct2);
        }
        catch (DriveException e)
        {
            await RefusedAsync(v, settings, e, ct2);
            return;
        }

        if (found.Changed) await _store.SaveListingAsync(v, now => DriveSync.Rebase(found.Listing, found.From, now), ct2);
        var status = await IndexAsync(v, settings, null, only is null ? _time.GetUtcNow() + IndexingTime : null, held, ct2);
        await RemoveUnlistedAsync(v, ct2);
        var missing = found.Missing.Count == 0 ? null : found.Missing;
        if (missing is not null) _log.LogInformation("Drive {Vault}: {Count} picked folders aren't on the server", v.Id, missing.Count);
        await SaveAsync(v, settings, s => s with { SyncToken = status == DriveStatus.Unauthorised ? s.SyncToken : found.SyncToken, Status = status, Missing = missing }, ct2);
    }, ct);

    /// <summary>
    /// Runs <paramref name="work"/> with the drive's settings, one at a time per drive, while the drive may be indexed
    /// and its password wasn't refused. A drive without settings yet (being added) is left for the next turn.
    /// </summary>
    private async Task UnderCheckAsync(UnlockedVault v, Func<DriveSettings, CancellationToken, Task> work, CancellationToken ct)
    {
        if (v.Kind != VaultKinds.WebDav || v.Drive is null || !_catalog.MayIndex(v)) return;
        var gate = _checking.GetOrAdd(v.Id, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            if (!_catalog.MayIndex(v)) return;
            DriveSettings settings;
            try
            {
                settings = await _store.SettingsAsync(v, ct);
            }
            catch (InvalidDataException)
            {
                return;
            }

            if (settings.Status == DriveStatus.Unauthorised) return;
            try
            {
                await work(settings, ct);
            }
            catch (Exception e) when (e is VaultUnavailableException or VaultDeletedException)
            {
                // Re-keyed, deleted or locked meanwhile: the next check of the vault as it is then goes on.
                _log.LogInformation("Drive {Vault}: the check stopped: {Exception}", v.Id, e.GetType().Name);
            }
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>A refusal of the server's: a refused password marks the drive and stops its checks; anything else (out of
    /// reach, a timeout, an answer that isn't WebDAV) waits for the next turn, the index as it was.</summary>
    private async Task RefusedAsync(UnlockedVault v, DriveSettings settings, DriveException e, CancellationToken ct)
    {
        _log.LogInformation("Drive {Vault}: the server refused a check: {Code}", v.Id, e.Code);
        if (e.Code == DriveException.Unauthorised) await SaveAsync(v, settings, s => s with { Status = DriveStatus.Unauthorised }, ct);
    }

    /// <summary>The settings as they are now, changed by <paramref name="change"/>, if the picks and the password are still
    /// those the check used (else a later change is hers, and the next check starts from it) and anything changed.</summary>
    private Task SaveAsync(UnlockedVault v, DriveSettings used, Func<DriveSettings, DriveSettings> change, CancellationToken ct) => _store.ChangeSettingsAsync(v, now =>
    {
        if (now.Password != used.Password || !now.Picks.SequenceEqual(used.Picks, StringComparer.Ordinal)) return null;
        var changed = change(now);
        return changed.SyncToken != now.SyncToken || changed.Status != now.Status || !(changed.Missing ?? []).SequenceEqual(now.Missing ?? [], StringComparer.Ordinal) ? changed : null;
    }, ct);

    /// <summary>
    /// Indexes the listed files among <paramref name="paths"/> (all where null) whose embeddings aren't of their version,
    /// <see cref="PerDrive"/> at a time, while the owner's storage has room, starting none after <paramref name="until"/>.
    /// Files the server no longer has leave the listing. The drive's status afterwards: out of space where it stopped at
    /// the limit, paused where a budget held it.
    /// </summary>
    private async Task<DriveStatus> IndexAsync(
        UnlockedVault v, DriveSettings settings, IReadOnlyCollection<VaultPath>? paths, DateTimeOffset? until, TaskCompletionSource? held, CancellationToken ct)
    {
        // Nothing can be embedded: no file is read for it, at any check.
        if (_index.Providers.Resolve(v) is null)
        {
            _left.TryRemove(v.Id, out _);
            // Not read at its unlock: the catalog logged why, and its resolve raises Unlocked, which checks the drive again.
            if (v.EmbeddingsUnread) return DriveStatus.Ok;
            _log.LogWarning("Drive {Vault} uses the embedding provider {Provider}, which isn't configured; it isn't indexed", v.Id, v.EmbeddingProvider);
            return DriveStatus.Ok;
        }

        var listing = v.Drive!.Listing;
        var now = _time.GetUtcNow();
        var todo = listing.Files.Where(f => (paths is null || paths.Contains(f.Key)) && Indexed(f.Value) && (!IsPdf(f.Value) || _analyses.CanAnalyse)
                && !Waiting(v, f.Key, f.Value, now) && !_index.IsEmbedded(v, f.Key, Version(f.Value)))
            .OrderBy(f => f.Key.Value, StringComparer.Ordinal).ToList();
        if (todo.Count == 0)
        {
            if (paths is null) _left.TryRemove(v.Id, out _);
            return DriveStatus.Ok;
        }

        var progress = new RunProgress(todo);
        _progress[v.Id] = progress;
        var shared = v.Owner is { } owner ? Join(owner) : null;
        try
        {
            return await IndexAsync(v, settings, todo, progress, shared, until, held, ct);
        }
        finally
        {
            if (paths is null)
            {
                var left = progress.Through ? 0 : todo.Count(f => v.Drive!.Listing.Files.ContainsKey(f.Key) && !Waiting(v, f.Key, f.Value, now) && !_index.IsEmbedded(v, f.Key, Version(f.Value)));
                if (left > 0) _left[v.Id] = left;
                else _left.TryRemove(v.Id, out _);
            }

            _progress.TryRemove(KeyValuePair.Create(v.Id, progress));
            if (shared is not null) Leave(v.Owner!, shared);
        }
    }

    /// <summary>The owner's room for a run: the one her runs under way share, else figured anew.</summary>
    private OwnerRoom Join(string owner)
    {
        lock (_rooms)
        {
            if (!_rooms.TryGetValue(owner, out var shared) || shared.Room.IsFaulted || shared.Room.IsCanceled)
            {
                _rooms[owner] = shared = new OwnerRoom(RoomAsync(owner, _stopping.Token));
            }

            shared.Runs++;
            return shared;
        }
    }

    private void Leave(string owner, OwnerRoom shared)
    {
        lock (_rooms)
        {
            if (--shared.Runs == 0 && _rooms.GetValueOrDefault(owner) == shared) _rooms.Remove(owner);
        }
    }

    /// <summary>What the owner's storage limit leaves her now; null without a limit.</summary>
    private async Task<long?> RoomAsync(string owner, CancellationToken ct) =>
        await _quota.LimitAsync(owner, ct) is { } limit ? limit - (await _quota.FigureAsync(owner, ct)).Used : null;

    private async Task<DriveStatus> IndexAsync(
        UnlockedVault v, DriveSettings settings, List<KeyValuePair<VaultPath, DriveFile>> todo, RunProgress progress, OwnerRoom? shared, DateTimeOffset? until,
        TaskCompletionSource? held, CancellationToken ct)
    {
        var ownerSlots = _byOwner.GetOrAdd(v.Owner ?? v.Id, _ => new SemaphoreSlim(PerOwner));
        long? room = shared is null ? null : await shared.Room.WaitAsync(ct);
        var credentials = new DriveCredentials(settings.Username, settings.Password);
        var gone = new ConcurrentBag<VaultPath>();
        var (full, paused, locked, refused) = (false, false, false, (DriveException?)null);
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);

        await Parallel.ForEachAsync(todo, new ParallelOptions { MaxDegreeOfParallelism = PerDrive, CancellationToken = ct }, async (entry, _) =>
        {
            var (path, file) = entry;
            Interlocked.Increment(ref progress.Started);
            progress.Now[path] = 0;
            try
            {
                await IndexFileAsync(path, file);
            }
            finally
            {
                progress.Now.TryRemove(path, out byte _);
                Interlocked.Increment(ref progress.Done);
            }
        });

        async Task IndexFileAsync(VaultPath path, DriveFile file)
        {
            if (stop.IsCancellationRequested || locked || _time.GetUtcNow() > until) return;
            if (room is { } r && Interlocked.Read(ref shared!.Spent) >= r)
            {
                full = true;
                return;
            }

            // Before the file is read, and with no slot in hand while it waits; asked again with the slots, as the owner's
            // other files may have spent her tokens while this one waited for them.
            while (true)
            {
                if (!await MayEmbedAsync()) return;
                await ownerSlots.WaitAsync(ct);
                try
                {
                    await _serverWide.WaitAsync(ct);
                }
                catch
                {
                    ownerSlots.Release();
                    throw;
                }

                var free = false;
                try
                {
                    free = await HeldAsync() is null;
                }
                finally
                {
                    if (!free)
                    {
                        _serverWide.Release();
                        ownerSlots.Release();
                    }
                }

                if (free) break;
            }

            try
            {
                var chunks = await ReadAsync(v, settings.Address, credentials, path, file, stop.Token);
                if (chunks is null) return;
                var bytes = Bytes(v, chunks.Value.Chunks.Count, chunks.Value.Links);
                if (room is { } left && Interlocked.Add(ref shared!.Spent, bytes) > left)
                {
                    Interlocked.Add(ref shared.Spent, -bytes);
                    full = true;
                    return;
                }

                try
                {
                    await _index.EmbedTextAsync(v, path, Version(file), chunks.Value.Chunks, stop.Token);
                }
                catch (EmbeddingUnavailableException e) when (!e.ProviderDown)
                {
                    // Refused for its text: it holds up no other file, takes no room, and the next check tries it again.
                    if (room is not null) Interlocked.Add(ref shared!.Spent, -bytes);
                    _log.LogWarning("Drive {Vault}: the embedding provider refused a file: {Error}", v.Id, e.Message);
                    return;
                }

                _waiting.TryRemove((v.Id, path), out _);
                if (chunks.Value.Links is not null || v.Drive!.Links.ContainsKey(path)) await _store.SaveLinksAsync(v, path, chunks.Value.Links, stop.Token);
                if (v.Owner is { } owner) _quota.Adjust(owner, bytes);
            }
            catch (DriveException e) when (e.Code == DriveException.Gone)
            {
                gone.Add(path);
            }
            catch (DriveException e) when (e.Code == DriveException.TooLarge)
            {
                // Grown past what is indexed since it was listed: the next listing says so, and it leaves the index.
            }
            catch (DriveException e)
            {
                // A refused password, or the server out of reach: the rest waits for the next check.
                refused ??= e;
                await stop.CancelAsync();
            }
            catch (SidecarException e) when (e.Transient)
            {
                // Not read again at every check: it waits twice as long after each try, at most a day.
                var tries = _waiting.TryGetValue((v.Id, path), out var w) && w.Version == Version(file) ? w.Tries + 1 : 1;
                var wait = TimeSpan.FromTicks(Math.Min(LongestWait.Ticks, Interval.Ticks << Math.Min(tries, 10)));
                _waiting[(v.Id, path)] = (Version(file), _time.GetUtcNow() + wait, tries);
                _log.LogInformation("Drive {Vault}: a PDF waits for the sidecar: {Code}", v.Id, e.Code);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested && !ct.IsCancellationRequested)
            {
            }
            finally
            {
                _serverWide.Release();
                ownerSlots.Release();
            }
        }

        // Waits until the owner's tokens allow another file; false where the run is over, or a budget ends it.
        async Task<bool> MayEmbedAsync()
        {
            while (true)
            {
                if (stop.IsCancellationRequested || _time.GetUtcNow() > until || !_catalog.MayIndex(v)) return false;
                if (await HeldAsync() is not { } hold) return true;
                if (hold.Why == EmbeddingHoldReason.Budget)
                {
                    paused = true;
                    return false;
                }

                // Locked meanwhile, as nobody used it: the whole run ends, as its key doesn't stay in memory for the wait. The
                // next unlock goes on.
                if (locked = locked || !_catalog.IsOpen(v)) return false;
                held?.TrySetResult();
                if (hold.Until - _time.GetUtcNow() is { Ticks: > 0 } wait)
                {
                    try
                    {
                        await Task.Delay(wait, _time, stop.Token);
                    }
                    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
                    {
                        return false;
                    }

                    if (locked = locked || !_catalog.IsOpen(v)) return false;
                }
            }
        }

        Task<EmbeddingHold?> HeldAsync() => _index.HoldAsync(v, ct);

        progress.Through = refused is null && !(_time.GetUtcNow() > until);
        if (!gone.IsEmpty) await _store.SaveListingAsync(v, l => l with { Files = l.Files.RemoveRange(gone) }, ct);
        if (refused is { } e2)
        {
            _log.LogInformation("Drive {Vault}: the server refused a read: {Code}", v.Id, e2.Code);
            return e2.Code == DriveException.Unauthorised ? DriveStatus.Unauthorised : v.Drive!.Status;
        }

        if (full) _log.LogInformation("Drive {Vault}: indexing stopped at the owner's storage limit", v.Id);
        return full ? DriveStatus.OutOfSpace : paused ? DriveStatus.Paused : DriveStatus.Ok;
    }

    /// <summary>
    /// The file read once and split into what is embedded: a Markdown or text file's chunks, and a Markdown file's link
    /// targets (no link text, §4.1); a PDF's pages through the sidecar, nothing of it stored. Null if it isn't to be
    /// indexed after all. The text goes with the return.
    /// </summary>
    private async Task<(IReadOnlyList<(int StartLine, int Part, string Text)> Chunks, DriveLinks? Links)?> ReadAsync(
        UnlockedVault v, Uri address, DriveCredentials credentials, VaultPath path, DriveFile file, CancellationToken ct)
    {
        var pdf = IsPdf(file);
        await using var read = await _client.GetAsync(address, credentials, file.Path, pdf ? AttachmentFormat.MaxBytes : NoteWriter.MaxBytes, ct, deadline: true);
        var bound = _index.Bound;
        if (pdf)
        {
            var pages = await _analyses.AnalyseTransientAsync(read.Content, ct);
            var title = Chunker.PdfTitle(path);
            return ([.. pages.SelectMany((text, i) => Chunker.SplitPage(title, i + 1, text, bound).Select(c => (i + 1, c.Part, c.EmbeddingText)))], null);
        }

        string text;
        using (var reader = new StreamReader(read.Content, Encoding.UTF8))
        {
            text = await reader.ReadToEndAsync(ct);
        }

        var chunks = Chunker.Split(new Note(path, text), bound).Select(c => (c.StartLine, c.Part, c.EmbeddingText)).ToList();
        if (!file.Path.EndsWith(".md", StringComparison.OrdinalIgnoreCase)) return (chunks, null);
        var targets = NoteLink.Parse(text).Where(l => l.Target.Length > 0).Select(l => new DriveLinkTarget(l.Target, l.Line)).ToList();
        var aliases = NoteAliases.Of(text);
        return (chunks, targets.Count == 0 && aliases.Count == 0 ? null : new DriveLinks(targets, aliases));
    }

    /// <summary>Takes out of the index (embeddings, link targets) every path the listing doesn't hold as a file it indexes:
    /// files gone, folders unpicked, and what an unpicking under a re-keying left behind.</summary>
    private async Task RemoveUnlistedAsync(UnlockedVault v, CancellationToken ct)
    {
        var files = v.Drive!.Listing.Files;
        bool Kept(VaultPath p) => files.TryGetValue(p, out var f) && Indexed(f);
        await _index.ForgetAsync(v, [.. v.Embeddings.Keys.Where(p => !Kept(p))], ct);
        foreach (var p in v.Drive.Links.Keys.Where(p => !Kept(p)).ToList()) await _store.SaveLinksAsync(v, p, null, ct);
        foreach (var key in _waiting.Keys.Where(k => k.Vault == v.Id && !Kept(k.Path))) _waiting.TryRemove(key, out _);
    }

    /// <summary>Indexed: an indexable file (§4.2) up to the size a note may have, a PDF up to the size one is analysed at.</summary>
    private static bool Indexed(DriveFile f) =>
        f.Indexable && f.Size <= (IsPdf(f) ? AttachmentFormat.MaxBytes : NoteWriter.MaxBytes);

    private static bool IsPdf(DriveFile f) => f.Path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase);

    /// <summary>A PDF at this version waits for the sidecar until a time not reached yet.</summary>
    private bool Waiting(UnlockedVault v, VaultPath path, DriveFile f, DateTimeOffset now) =>
        _waiting.TryGetValue((v.Id, path), out var w) && w.Version == Version(f) && now < w.Until;

    /// <summary>The version a file's embeddings are of: its ETag, or its size and time where the server gives none.</summary>
    internal static string Version(DriveFile f) => f.ETag ?? $"{f.Size}@{f.Modified?.ToUnixTimeSeconds()}";

    /// <summary>About what a file's index takes in the database: its embeddings (half-precision vectors in base64) and
    /// its link targets.</summary>
    private long Bytes(UnlockedVault v, int chunks, DriveLinks? links)
    {
        var dimensions = _index.Providers.Resolve(v)?.Driver.Dimensions is > 0 and var d ? d : UnknownDimensions;
        return 256 + chunks * (dimensions * 8L / 3 + 128) + (links is null ? 0 : 128 + links.Targets.Sum(t => t.Target.Length * 2L + 32) + links.Aliases.Sum(a => a.Length * 2L + 8));
    }
}

/// <summary>An index run of a drive under way: the files it has done and those it has to do.</summary>
public sealed record DriveProgress(int Done, int Total);
