// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Microsoft.Extensions.Logging;
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Providers;

/// <summary>What one connection does for one capability: who it serves, whether people's own keys work, and an optional key of its own.</summary>
[BsonIgnoreExtraElements]
public sealed class RowDocument
{
    /// <summary><c>off</c>, <c>all</c> or <c>pick</c>.</summary>
    [BsonElement("serves")]
    public string Serves { get; set; } = "off";

    [BsonElement("own")]
    public bool Own { get; set; } = true;

    [BsonElement("key"), BsonIgnoreIfNull]
    public byte[]? Key { get; set; }

    [BsonElement("keyLast4"), BsonIgnoreIfNull]
    public string? KeyLast4 { get; set; }

    [BsonElement("keyId"), BsonIgnoreIfNull]
    public string? KeyId { get; set; }
}

/// <summary>A provider connection (collection <c>providers</c>). Its keys are sealed; only the last four characters are readable.</summary>
[BsonIgnoreExtraElements]
public sealed class ConnectionDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("kind")]
    public string Kind { get; set; } = ProviderStore.ConnectionKind;

    [BsonElement("scope")]
    public string Scope { get; set; } = "instance";

    [BsonElement("type")]
    public string Type { get; set; } = "";

    [BsonElement("label")]
    public string Label { get; set; } = "";

    [BsonElement("order")]
    public int Order { get; set; }

    [BsonElement("key"), BsonIgnoreIfNull]
    public byte[]? Key { get; set; }

    [BsonElement("keyLast4"), BsonIgnoreIfNull]
    public string? KeyLast4 { get; set; }

    /// <summary>Names the sealing key that sealed <see cref="Key"/>.</summary>
    [BsonElement("keyId"), BsonIgnoreIfNull]
    public string? KeyId { get; set; }

    /// <summary>The address of an endpoint type (Ollama).</summary>
    [BsonElement("endpoint"), BsonIgnoreIfNull]
    public string? Endpoint { get; set; }

    /// <summary>The Qwen3-Embedding size an Ollama connection embeds with, one of <see cref="OllamaOptions.Models"/>; null is <c>8b</c>.</summary>
    [BsonElement("ollamaModel"), BsonIgnoreIfNull]
    public string? OllamaModel { get; set; }

    /// <summary>How long an Ollama connection keeps the model loaded, 0 to 60 minutes; null is 4, 0 is off.</summary>
    [BsonElement("keepAliveMinutes"), BsonIgnoreIfNull]
    public int? KeepAliveMinutes { get; set; }

    [BsonElement("rows")]
    public Dictionary<string, RowDocument> Rows { get; set; } = [];

    /// <summary>An endpoint's tie to its type and address under the sealing key (<see cref="SealingKey.Bind"/>), made when
    /// it is added: one whose address was changed in the database since serves nobody.</summary>
    [BsonElement("binding"), BsonIgnoreIfNull]
    public byte[]? Binding { get; set; }

    /// <summary>Raised by every change, which writes only over the revision it read (<see cref="ProviderStore.ChangeAsync"/>).</summary>
    [BsonElement("rev")]
    public long Rev { get; set; }
}

/// <summary>Settings per capability: the default connection and the budgets and price group where the capability has them.</summary>
[BsonIgnoreExtraElements]
public sealed class CapabilityDocument
{
    /// <summary><c>cap:</c> and the capability id.</summary>
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("kind")]
    public string Kind { get; set; } = ProviderStore.CapabilityKind;

    [BsonElement("scope")]
    public string Scope { get; set; } = "instance";

    [BsonElement("defaultConnection"), BsonIgnoreIfNull]
    public string? DefaultConnection { get; set; }

    [BsonElement("personBudget"), BsonIgnoreIfNull]
    public long? PersonBudget { get; set; }

    [BsonElement("poolBudget"), BsonIgnoreIfNull]
    public long? PoolBudget { get; set; }

    [BsonElement("maxGroup"), BsonIgnoreIfNull]
    public string? MaxGroup { get; set; }

    /// <summary>The tokens an account's notes may cost per minute (<c>cap:embeddings</c> only); null is no limit.</summary>
    [BsonElement("tokensPerMinute"), BsonIgnoreIfNull]
    public long? TokensPerMinute { get; set; }

    /// <summary>A budget that is used up pauses indexing instead of only warning (<c>cap:embeddings</c> only).</summary>
    [BsonElement("pauseOverBudget"), BsonIgnoreIfDefault]
    public bool PauseOverBudget { get; set; }

    /// <summary>The ElevenLabs region (<c>cap:read</c> and <c>cap:dictate</c>).</summary>
    [BsonElement("region"), BsonIgnoreIfNull]
    public string? Region { get; set; }

    [BsonElement("zeroRetention"), BsonIgnoreIfNull]
    public bool? ZeroRetention { get; set; }

    /// <summary>The text-to-speech model on <c>cap:read</c>, the speech-to-text model on <c>cap:dictate</c>.</summary>
    [BsonElement("model"), BsonIgnoreIfNull]
    public string? Model { get; set; }

    /// <summary>The voice that reads aloud (<c>cap:read</c> only).</summary>
    [BsonElement("defaultVoice"), BsonIgnoreIfNull]
    public string? DefaultVoice { get; set; }

    /// <summary>
    /// The default <c>.env</c> had before the page took semantic search over, under the name <c>.env</c> gave it (a
    /// provider type, or a name the page reads as one; <c>cap:embeddings</c> only): vaults that never chose keep it until
    /// the admin names a default connection.
    /// </summary>
    [BsonElement("legacyDefault"), BsonIgnoreIfNull]
    public string? LegacyDefault { get; set; }
}

public sealed record ProvidersView(bool Sealing, IReadOnlyList<ConnectionDocument> Connections, IReadOnlyDictionary<string, CapabilityDocument> Capabilities);

/// <summary>
/// The provider connections and capability settings (collection <c>providers</c>, the providers admin design). Keys are
/// sealed under the <see cref="SealingKey"/>; without one, or under another one, they stay in the database untouched and
/// open to nothing.
/// </summary>
public sealed class ProviderStore(IMongoDatabase db, SealingKey sealing, ILogger<ProviderStore>? log = null)
{
    public const string CollectionName = "providers";
    internal const string ConnectionKind = "connection";
    internal const string CapabilityKind = "capability";

    private const string SeededMarker = "seeded";

    /// <summary>Its own marker: databases seeded by the LLM step already carry <see cref="SeededMarker"/>.</summary>
    private const string ElevenLabsSeededMarker = "seeded:elevenlabs";

    /// <summary>Its own marker: connections made before semantic search came to the page lack the row.</summary>
    private const string EmbeddingsSeededMarker = "seeded:embeddings";

    private const string IdAlphabet = "abcdefghijklmnopqrstuvwxyz234567";

    private bool _ready;
    private long _version;

    /// <summary>The endpoints whose binding didn't verify, logged once per process rather than on every read.</summary>
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> _unboundLogged = new(StringComparer.Ordinal);

    /// <summary>Raised by every write of this instance, so that readers can cache the page until it changes.</summary>
    public long Version => Interlocked.Read(ref _version);

    /// <summary>Raised after every write of this instance, for readers that refresh at once rather than on their next read.</summary>
    public event Action? Written;

    private void Touch()
    {
        Interlocked.Increment(ref _version);
        Written?.Invoke();
    }

    /// <summary>For writes to the page made outside this store (a person's picks): raises <see cref="Version"/> and <see cref="Written"/>.</summary>
    public void Touched() => Touch();

    private IMongoCollection<ConnectionDocument> Connections => db.GetCollection<ConnectionDocument>(CollectionName);

    private IMongoCollection<CapabilityDocument> Caps => db.GetCollection<CapabilityDocument>(CollectionName);

    private async Task EnsureReadyAsync(CancellationToken ct)
    {
        if (_ready) return;
        await Connections.Indexes.CreateOneAsync(
            new CreateIndexModel<ConnectionDocument>(Builders<ConnectionDocument>.IndexKeys.Ascending(d => d.Kind).Ascending(d => d.Order)), cancellationToken: ct);
        _ready = true;
    }

    public async Task<ProvidersView> ReadAsync(CancellationToken ct)
    {
        await EnsureReadyAsync(ct);
        await SeedAsync(ct);
        var connections = await Connections.Find(c => c.Kind == ConnectionKind).SortBy(c => c.Order).ToListAsync(ct);
        var caps = await Caps.Find(c => c.Kind == CapabilityKind).ToListAsync(ct);
        return new ProvidersView(sealing.Present, connections, caps.ToDictionary(c => c.Id["cap:".Length..]));
    }

    /// <summary>
    /// The starting state, once per marker. The ids are fixed, so servers seeding at once insert the same documents and
    /// the duplicates are ignored; the marker comes last, so a crash in between is completed by the next read, and a
    /// deleted connection stays deleted once the marker is there. Own keys are allowed on every LLM type: each carries a
    /// curated model. ElevenLabs is seeded closed (its own marker, so older databases get it once): own voice keys work
    /// today only under <c>KUMBU_VOICE_BYOK</c>, so anything else would open voice on upgrade. The search-by-meaning
    /// rows come closed for the same reason, to every connection that lacks one (its own marker again).
    /// </summary>
    private async Task SeedAsync(CancellationToken ct)
    {
        var marker = db.GetCollection<BsonDocument>(CollectionName);
        if (!await HasMarkerAsync(marker, SeededMarker, ct))
        {
            var order = 0;
            var seeds = ProviderTypes.All.Where(t => t.Capabilities.Contains(Capabilities.Llm) && !t.Endpoint)
                .Select(t =>
                {
                    var c = New(t, t.Name, null, order++);
                    c.Id = "c_seed_" + t.Id;
                    c.Rows[Capabilities.Llm].Own = true;
                    return c;
                });
            await InsertSeedsAsync(seeds, ct);
            await InsertMarkerAsync(marker, SeededMarker, ct);
        }

        if (!await HasMarkerAsync(marker, ElevenLabsSeededMarker, ct))
        {
            var last = await Connections.Find(c => c.Kind == ConnectionKind).SortByDescending(c => c.Order).FirstOrDefaultAsync(ct);
            var type = ProviderTypes.Find("elevenlabs")!;
            var c = New(type, type.Name, null, (last?.Order ?? -1) + 1);
            c.Id = "c_seed_elevenlabs";
            foreach (var row in c.Rows.Values) row.Own = false;
            await InsertSeedsAsync([c], ct);
            await InsertMarkerAsync(marker, ElevenLabsSeededMarker, ct);
        }

        if (!await HasMarkerAsync(marker, EmbeddingsSeededMarker, ct))
        {
            // Closed, as on a new connection: the vaults' providers stay what they were until the admin opens a row.
            var types = ProviderTypes.All.Where(t => t.Capabilities.Contains(Capabilities.Embeddings)).Select(t => t.Id).ToList();
            var f = Builders<ConnectionDocument>.Filter;
            await Connections.UpdateManyAsync(
                f.Eq(c => c.Kind, ConnectionKind) & f.In(c => c.Type, types) & f.Exists("rows." + Capabilities.Embeddings, false),
                Builders<ConnectionDocument>.Update.Set("rows." + Capabilities.Embeddings, ClosedRow()).Inc(c => c.Rev, 1),
                cancellationToken: ct);
            await InsertMarkerAsync(marker, EmbeddingsSeededMarker, ct);
        }
    }

    private static RowDocument ClosedRow() => new() { Serves = "off", Own = false };

    private static async Task<bool> HasMarkerAsync(IMongoCollection<BsonDocument> marker, string id, CancellationToken ct) =>
        await marker.CountDocumentsAsync(new BsonDocument("_id", id), cancellationToken: ct) > 0;

    private async Task InsertSeedsAsync(IEnumerable<ConnectionDocument> seeds, CancellationToken ct)
    {
        try
        {
            await Connections.InsertManyAsync(seeds, new InsertManyOptions { IsOrdered = false }, ct);
        }
        catch (MongoBulkWriteException e) when (e.WriteErrors.All(w => w.Category == ServerErrorCategory.DuplicateKey))
        {
        }
    }

    private static async Task InsertMarkerAsync(IMongoCollection<BsonDocument> marker, string id, CancellationToken ct)
    {
        try
        {
            await marker.InsertOneAsync(new BsonDocument { { "_id", id }, { "kind", "marker" } }, cancellationToken: ct);
        }
        catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
        {
        }
    }

    private static ConnectionDocument New(ProviderType type, string label, string? endpoint, int order) => new()
    {
        Id = NewId(),
        Type = type.Id,
        Label = label,
        Order = order,
        Endpoint = endpoint,
        // Semantic search starts closed: own keys there would hand everyone their own key on adding a TensorX connection.
        Rows = type.Capabilities.ToDictionary(c => c, c => c == Capabilities.Embeddings ? ClosedRow() : new RowDocument()),
    };

    private static string NewId() => "c_" + string.Create(12, 0, static (span, _) =>
    {
        Span<byte> bytes = stackalloc byte[12];
        RandomNumberGenerator.Fill(bytes);
        for (var i = 0; i < span.Length; i++) span[i] = IdAlphabet[bytes[i] & 31];
    });

    public async Task<ConnectionDocument> AddAsync(string type, string label, string? endpoint, CancellationToken ct)
    {
        var t = ProviderTypes.Find(type) ?? throw new ArgumentException($"Unknown provider type '{type}'.", nameof(type));
        await ReadAsync(ct);
        var last = await Connections.Find(c => c.Kind == ConnectionKind).SortByDescending(c => c.Order).FirstOrDefaultAsync(ct);
        var doc = New(t, label, endpoint, (last?.Order ?? -1) + 1);
        // A voice connection starts closed, as the seed does: own keys would open voice to everyone at once.
        if (t.Id == "elevenlabs") foreach (var row in doc.Rows.Values) row.Own = false;
        if (t.Endpoint && sealing.Present) doc.Binding = sealing.Bind(doc.Id, doc.Type, doc.Endpoint);
        await Connections.InsertOneAsync(doc, cancellationToken: ct);
        Touch();
        return doc;
    }

    /// <summary>
    /// Writes <paramref name="change"/> only over the revision it was made on: when another change came in between (a key
    /// removed, say), it is made again on the document as that left it, so no change brings back what another took away.
    /// </summary>
    public async Task ChangeAsync(string id, Action<ConnectionDocument> change, CancellationToken ct)
    {
        var f = Builders<ConnectionDocument>.Filter;
        while (true)
        {
            var doc = await Connections.Find(c => c.Id == id && c.Kind == ConnectionKind).FirstOrDefaultAsync(ct)
                ?? throw new KeyNotFoundException($"No connection '{id}'.");
            var rev = doc.Rev;
            change(doc);
            (doc.Id, doc.Rev) = (id, rev + 1);
            // A connection written before revisions has none, read as 0.
            var unchanged = f.Eq(c => c.Id, id) & (rev == 0 ? f.Eq(c => c.Rev, 0L) | f.Exists(c => c.Rev, false) : f.Eq(c => c.Rev, rev));
            if ((await Connections.ReplaceOneAsync(unchanged, doc, cancellationToken: ct)).MatchedCount == 1) break;
        }

        Touch();
    }

    public async Task RemoveAsync(string id, CancellationToken ct)
    {
        await Connections.DeleteOneAsync(c => c.Id == id && c.Kind == ConnectionKind, ct);
        Touch();
    }

    /// <summary>Seals <paramref name="key"/> for the connection, or for one capability's row; null removes it.</summary>
    public Task SetKeyAsync(string id, string? capability, string? key, CancellationToken ct) =>
        ChangeAsync(id, c => SetKey(c, capability, key), ct);

    /// <summary>As <see cref="SetKeyAsync"/>, on a document inside a <see cref="ChangeAsync"/>.</summary>
    public void SetKey(ConnectionDocument c, string? capability, string? key)
    {
        if (key is not null && !sealing.Present) throw new InvalidOperationException("There is no sealing key.");
        var blob = key is null ? null : sealing.Seal(c.Id, c.Type, c.Endpoint, capability ?? "key", key);
        var last4 = key is null ? null : key[^Math.Min(4, key.Length)..];
        var keyId = key is null ? null : sealing.KeyId;
        if (capability is null)
        {
            (c.Key, c.KeyLast4, c.KeyId) = (blob, last4, keyId);
            return;
        }

        if (!c.Rows.TryGetValue(capability, out var row)) c.Rows[capability] = row = new RowDocument();
        (row.Key, row.KeyLast4, row.KeyId) = (blob, last4, keyId);
    }

    /// <summary>Binds an endpoint to its type and the address it has now, under this sealing key (<see cref="Bound"/>): only
    /// for an address the admin has just confirmed, inside a <see cref="ChangeAsync"/>.</summary>
    public void Bind(ConnectionDocument c)
    {
        if (!sealing.Present) throw new InvalidOperationException("There is no sealing key.");
        c.Binding = sealing.Bind(c.Id, c.Type, c.Endpoint);
    }

    public async Task SetCapabilityAsync(string capability, Action<CapabilityDocument> change, CancellationToken ct)
    {
        var id = "cap:" + capability;
        var doc = await Caps.Find(c => c.Id == id).FirstOrDefaultAsync(ct) ?? new CapabilityDocument { Id = id };
        change(doc);
        doc.Id = id;
        await Caps.ReplaceOneAsync(c => c.Id == id, doc, new ReplaceOptions { IsUpsert = true }, ct);
        Touch();
    }

    /// <summary>
    /// The row's key for <paramref name="capability"/>, else the connection's. Null without a key, without a sealing key,
    /// when the stored one was sealed under another or for another type or address, or for an endpoint that isn't
    /// <see cref="Bound"/>: the connection then serves nobody, and nothing throws.
    /// </summary>
    public string? OpenKey(ConnectionDocument c, string? capability)
    {
        if (!sealing.Present || !Bound(c)) return null;
        if (capability is not null && c.Rows.TryGetValue(capability, out var row) && row.Key is not null) return Open(c, capability, row.Key, row.KeyId);
        return c.Key is null ? null : Open(c, "key", c.Key, c.KeyId);
    }

    /// <summary>
    /// Whether the connection is still the one the admin added: an endpoint only with a binding of its type and address
    /// under this sealing key (a type with a fixed address always; its key carries both). One that isn't serves nobody, as a
    /// key that doesn't open, and is logged once.
    /// </summary>
    public bool Bound(ConnectionDocument c)
    {
        if (ProviderTypes.Find(c.Type)?.Endpoint != true) return true;
        if (sealing.Binds(c.Id, c.Type, c.Endpoint, c.Binding)) return true;
        if (sealing.Present && _unboundLogged.TryAdd(c.Id, 0)) log?.LogWarning("Connection {Connection} isn't bound to its address under this sealing key and serves nobody", c.Id);
        return false;
    }

    /// <summary>For the page: a key stored for the row (<paramref name="capability"/>), or for the connection (null), that
    /// doesn't open under this sealing key; for the connection also an endpoint that isn't <see cref="Bound"/>.</summary>
    public bool Unopenable(ConnectionDocument c, string? capability)
    {
        if (!sealing.Present) return false;
        if (capability is not null) return c.Rows.GetValueOrDefault(capability) is { Key: { } blob } row && Open(c, capability, blob, row.KeyId) is null;
        return (c.Key is not null && Open(c, "key", c.Key, c.KeyId) is null) || !Bound(c);
    }

    private string? Open(ConnectionDocument c, string slot, byte[] blob, string? keyId) =>
        keyId == sealing.KeyId ? sealing.Open(c.Id, c.Type, c.Endpoint, slot, blob) : null;
}
