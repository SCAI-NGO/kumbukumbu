// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Channels;
using Kumbu.Server.Accounts;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using ConnectionDocument = Kumbu.Server.Providers.ConnectionDocument;

namespace Kumbu.Server.Search;

/// <summary>A connection whose server key embeds for the page: <see cref="Serves"/> is <c>all</c> or <c>pick</c>;
/// <see cref="Key"/> is opened, null only for an Ollama endpoint without a token.</summary>
public sealed record EmbeddingConnection(ConnectionDocument Connection, ProviderType Type, string Serves, string? Key);

/// <summary>
/// The page's search-by-meaning settings at one moment (the providers admin design §2.3–§2.5). A vault names a provider
/// type (<c>tensorx</c>, <c>mistral</c>, <c>ollama</c>), <see cref="Byok.Provider"/> for the owner's own TensorX key, or
/// <see cref="EmbeddingProviders.Internal"/>; which connection's key serves it depends on its owner.
/// </summary>
/// <param name="Serving">In the admin's order: the rows that serve, whose key opens; none without a sealing key.</param>
/// <param name="OwnKeys">A TensorX row lets people bring their own key.</param>
/// <param name="Picked">The people picked for semantic search, for the rows that serve only them.</param>
/// <param name="LegacyDefault">The default <c>.env</c> had (<see cref="EmbeddingsCarryOver"/>). Kept without a sealing key
/// too: it is a name, not a key, and a vault that follows it while nothing serves it is found by words, its vectors kept,
/// rather than embedded anew on the internal model.</param>
/// <param name="Aliases">Stored vault names the page reads as a provider type (<see cref="EmbeddingsCarryOver"/>), with or
/// without a sealing key; empty without a locked start before.</param>
/// <param name="CarriedDefault">The default <c>.env</c> had, under its own name, kept after the admin let
/// <paramref name="LegacyDefault"/> go (<see cref="EmbeddingsCarryOver.ReadNamesAsync"/>); null without a locked start before.</param>
public sealed record EmbeddingsPage(
    IReadOnlyList<EmbeddingConnection> Serving, string? DefaultConnection, string? LegacyDefault, bool OwnKeys,
    IReadOnlySet<string> Picked, IReadOnlyDictionary<string, string> Aliases, string? CarriedDefault = null)
{
    /// <summary>The tokens an account's notes may cost per minute; null is no limit. This and the three below only slow or
    /// pause indexing (<see cref="EmbeddingLimits"/>): they change no vault's provider, so the fingerprint leaves them out.</summary>
    public long? TokensPerMinute { get; init; }

    /// <summary>A budget used up pauses indexing; false: it only warns the admin.</summary>
    public bool PauseOverBudget { get; init; }

    public long? PersonBudget { get; init; }

    public long? PoolBudget { get; init; }

    /// <summary>Locked, or not read yet: nothing serves, no own keys, every vault without a choice on the internal model.</summary>
    public static EmbeddingsPage Empty { get; } = new([], null, null, false, FrozenSet<string>.Empty, FrozenDictionary<string, string>.Empty);

    /// <summary>The connection that embeds a vault of <paramref name="owner"/> named <paramref name="type"/>: among those that
    /// serve her (a vault without an owner only by <c>all</c> rows), the default connection, else the first.</summary>
    public EmbeddingConnection? For(string type, string? owner)
    {
        EmbeddingConnection? first = null;
        foreach (var s in Serving)
        {
            if (s.Type.Id != type || !ServesOwner(s, owner)) continue;
            if (s.Connection.Id == DefaultConnection) return s;
            first ??= s;
        }

        return first;
    }

    /// <summary>What a vault of <paramref name="owner"/> that never chose uses: the default connection's type where it
    /// serves her; else the default <c>.env</c> had while there is one; else the internal model. The default <c>.env</c>
    /// had keeps the name <c>.env</c> gave it (read through <see cref="Name"/>), also once a default connection of its
    /// type takes over (<see cref="CarriedDefault"/>): the vaults that followed it keep the model key of that name, and
    /// members their OK, rather than being embedded anew because the admin chose what they already ran on.</summary>
    public string DefaultFor(string? owner)
    {
        if (Serving.FirstOrDefault(s => s.Connection.Id == DefaultConnection) is not { } d || !ServesOwner(d, owner)) return LegacyDefault ?? EmbeddingProviders.Internal;
        return CarriedDefault is { } carried && Name(carried) == d.Type.Id ? carried : d.Type.Id;
    }

    /// <summary>The connections that would embed a vault of <paramref name="owner"/>, one per provider type that serves her
    /// (<see cref="For"/>), in the order of <see cref="ProviderTypes.All"/>.</summary>
    public IEnumerable<EmbeddingConnection> ServingFor(string? owner) =>
        ProviderTypes.All.Select(t => For(t.Id, owner)).OfType<EmbeddingConnection>();

    public string Name(string stored) => Aliases.GetValueOrDefault(stored, stored);

    /// <summary>Whether a vault may name <paramref name="name"/>: the internal model, own TensorX keys while a row allows
    /// them, a type while any of its connections serves.</summary>
    public bool Offers(string name) =>
        name == EmbeddingProviders.Internal || (name == Byok.Provider ? OwnKeys : Serving.Any(s => s.Type.Id == name));

    private bool ServesOwner(EmbeddingConnection s, string? owner) =>
        s.Serves == "all" || (s.Serves == "pick" && owner is not null && Picked.Contains(owner));
}

/// <summary>
/// Keeps the page's search-by-meaning settings at hand (ADR 0196, the providers admin design §4). Any embeddings variable
/// in <c>.env</c> locks the capability: then the page is never read and <see cref="PageAsync"/> is <see cref="EmbeddingsPage.Empty"/>.
/// Otherwise a request reads the page once through <see cref="PageAsync"/>: kept until this server writes it or it is 30
/// seconds old (another server's write). The background loop reads it every 30 seconds and at once after a write here,
/// so <see cref="Changed"/> comes without waiting for a request.
/// </summary>
public sealed class EmbeddingsAccess(
    ProviderStore store, SealingKey sealing, IMongoDatabase db, IOptions<KumbuOptions> options, TimeProvider time, ILogger<EmbeddingsAccess> log,
    EmbeddingsCarryOver? carryOver = null)
    : BackgroundService
{
    /// <summary>Another server of the same database writes without raising this one's <see cref="ProviderStore.Version"/>.</summary>
    public static readonly TimeSpan Kept = TimeSpan.FromSeconds(30);

    private sealed record Snapshot(long Version, DateTimeOffset At, EmbeddingsPage Page, string Fingerprint);

    private static readonly string EmptyFingerprint = Fingerprint(EmbeddingsPage.Empty);

    private readonly Lock _gate = new();

    private Snapshot? _kept;

    private bool _failureLogged;

    private volatile bool _moved;

    private long _reads;

    public bool Locked { get; } = ProvidersAdminApi.Locked(options.Value)[Capabilities.Embeddings] is not null;

    /// <summary>For tests: whether the loop runs. Test hosts share one database; tests read through <see cref="PageAsync"/>.</summary>
    internal bool RunsOnItsOwn { get; set; } = true;

    /// <summary>The page as last read; <see cref="EmbeddingsPage.Empty"/> until then, and always while locked.</summary>
    public EmbeddingsPage Current => Volatile.Read(ref _kept)?.Page ?? EmbeddingsPage.Empty;

    /// <summary>How many reads have been kept so far: a reader that saw a read fail can tell whether one has worked since.</summary>
    public long Reads => Interlocked.Read(ref _reads);

    /// <summary>Raised after a read whose page differs from the kept one. A subscriber that throws is logged and passed over.</summary>
    public event Action? Changed;

    public async Task<EmbeddingsPage> PageAsync(CancellationToken ct)
    {
        if (Locked) return EmbeddingsPage.Empty;
        if (Volatile.Read(ref _kept) is { } kept && kept.Version == store.Version && time.GetUtcNow() - kept.At < Kept) return kept.Page;
        return await ReadAsync(ct);
    }

    private async Task<EmbeddingsPage> ReadAsync(CancellationToken ct)
    {
        // Taken before the read: a write while it runs leaves the version behind, so the next request reads again.
        var version = store.Version;
        var at = time.GetUtcNow();
        if (!_moved && carryOver is not null)
        {
            // A start that was locked carries its default before anything reads the page: a vault that never chose must
            // not resolve to the internal model only because the move hadn't run yet. Moving twice writes the same values.
            // A failed move doesn't fail the read: the page is served as it stands, and the next read (or the hosted
            // service) tries again.
            try
            {
                await carryOver.MoveAsync(ct);
                _moved = true;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning(e, "Carrying semantic search from .env to the page failed; reading the page as it stands");
            }
        }

        var view = await store.ReadAsync(ct);
        var picked = await db.GetCollection<UserDocument>("users")
            .Find(Builders<UserDocument>.Filter.AnyEq(u => u.ProviderPicks, Capabilities.Embeddings))
            .Project(u => u.Id).ToListAsync(ct);
        var (aliases, carried) = await EmbeddingsCarryOver.ReadNamesAsync(db, ct);
        return Keep(version, at, Build(view, picked, aliases, carried));
    }

    /// <summary>
    /// Keeps <paramref name="page"/>, read from <paramref name="version"/> on at <paramref name="at"/>, unless the kept page
    /// is newer: a slower read that started before a write must not bring back what the write changed. Returns the page
    /// kept; raises <see cref="Changed"/> when that is a different one.
    /// </summary>
    internal EmbeddingsPage Keep(long version, DateTimeOffset at, EmbeddingsPage page)
    {
        var fingerprint = Fingerprint(page);
        bool changed;
        lock (_gate)
        {
            if (_kept is { } kept && (version < kept.Version || (version == kept.Version && at < kept.At))) return kept.Page;
            changed = fingerprint != (_kept?.Fingerprint ?? EmptyFingerprint);
            Volatile.Write(ref _kept, new Snapshot(version, at, page, fingerprint));
            Interlocked.Increment(ref _reads);
        }

        if (changed) RaiseChanged();
        return page;
    }

    private EmbeddingsPage Build(ProvidersView view, IEnumerable<string> picked, IReadOnlyDictionary<string, string> aliases, string? carried)
    {
        var serving = new List<EmbeddingConnection>();
        var ownKeys = false;
        foreach (var c in view.Connections)
        {
            // Tolerates a connection without the row: a server of an older version may write one during a rolling start.
            if (ProviderTypes.Find(c.Type) is not { } type || !type.Capabilities.Contains(Capabilities.Embeddings)
                || c.Rows.GetValueOrDefault(Capabilities.Embeddings) is not { } row) continue;
            if (type.Id == "tensorx" && row.Own) ownKeys = true;
            if (row.Serves is not ("all" or "pick") || !sealing.Present) continue;
            var key = store.OpenKey(c, Capabilities.Embeddings);
            if (type.Endpoint)
            {
                // An endpoint serves without a token, but not with one that no longer opens, not without an address, and
                // not at an address other than the one the admin added it with.
                var stored = row.Key is not null || c.Key is not null;
                if (string.IsNullOrEmpty(c.Endpoint) || (stored && key is null) || !store.Bound(c)) continue;
            }
            else if (key is null)
            {
                continue;
            }

            serving.Add(new EmbeddingConnection(c, type, row.Serves, key));
        }

        var cap = view.Capabilities.GetValueOrDefault(Capabilities.Embeddings);
        return new EmbeddingsPage(serving, cap?.DefaultConnection, cap?.LegacyDefault, ownKeys,
            picked.ToFrozenSet(StringComparer.Ordinal), aliases, carried)
        {
            TokensPerMinute = cap?.TokensPerMinute, PauseOverBudget = cap?.PauseOverBudget ?? false,
            PersonBudget = cap?.PersonBudget, PoolBudget = cap?.PoolBudget,
        };
    }

    /// <summary>What a page resolves to, never a key: two reads with the same fingerprint embed every vault alike. Its limits
    /// are left out: a changed budget must not make every open vault catch up.</summary>
    private static string Fingerprint(EmbeddingsPage page)
    {
        var b = new StringBuilder();
        foreach (var s in page.Serving)
        {
            var c = s.Connection;
            var row = c.Rows[Capabilities.Embeddings];
            b.AppendJoin('\u001f', "c", c.Id, s.Type.Id, c.Label, s.Serves, Sealed(c.Key), c.KeyId, Sealed(row.Key), row.KeyId, c.Endpoint, c.OllamaModel, c.KeepAliveMinutes)
                .Append('\u001e');
        }

        b.AppendJoin('\u001f', "d", page.DefaultConnection, page.LegacyDefault, page.CarriedDefault, page.OwnKeys).Append('\u001e');
        b.Append('p').AppendJoin("", page.Picked.Order(StringComparer.Ordinal).Select(id => "\u001f" + id)).Append('\u001e');
        foreach (var (from, to) in page.Aliases.OrderBy(a => a.Key, StringComparer.Ordinal)) b.AppendJoin('\u001f', "a", from, to).Append('\u001e');
        return b.ToString();
    }

    /// <summary>A hash of the sealed blob, which every key write seals anew: a new key with the same last four still counts.</summary>
    private static string? Sealed(byte[]? blob) => blob is null ? null : Convert.ToHexString(SHA256.HashData(blob), 0, 8);

    private void RaiseChanged()
    {
        if (Changed is not { } handlers) return;
        foreach (var handler in handlers.GetInvocationList().Cast<Action>())
        {
            try
            {
                handler();
            }
            catch (Exception e)
            {
                log.LogWarning(e, "A reader of the search-by-meaning settings failed on a change");
            }
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (Locked || !RunsOnItsOwn) return;
        // One pending signal is enough: the read after it sees every write before it. TryWrite never throws, so a
        // write to the store never fails for this reader's sake.
        var written = Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });
        void OnWritten() => written.Writer.TryWrite(true);
        store.Written += OnWritten;
        try
        {
            await Task.Yield();
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await ReadAsync(stoppingToken);
                    _failureLogged = false;
                }
                catch (Exception e) when (!stoppingToken.IsCancellationRequested)
                {
                    if (!_failureLogged) log.LogWarning("Reading the search-by-meaning settings failed; retrying every 30 seconds ({Error})", e.Message);
                    _failureLogged = true;
                }

                using var wait = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                var tick = Task.Delay(Kept, time, wait.Token);
                var signal = written.Reader.WaitToReadAsync(wait.Token).AsTask();
                await Task.WhenAny(tick, signal);
                await wait.CancelAsync();
                written.Reader.TryRead(out _);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
        }
        finally
        {
            store.Written -= OnWritten;
        }
    }
}
