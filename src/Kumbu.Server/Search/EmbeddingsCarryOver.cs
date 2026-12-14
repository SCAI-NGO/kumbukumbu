// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Frozen;
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Search;

/// <summary>
/// Carries search by meaning from <c>.env</c> to the page (the providers admin design §4, the vault migration). Every
/// locked start records in a marker which provider names of <c>.env</c> are a type's preset, the default (under its own
/// name), and whether people's own TensorX keys were on. The first unlocked start after it carries the default as the
/// page's legacy default (unless the page has a default connection) and, after BYOK, lets every TensorX connection take
/// people's own keys.
/// <para>
/// Why carry them: the vaults that followed the old default, and those on their owners' keys, would otherwise be embedded
/// anew on the internal model and again once the admin set the page up, spending the owners' tokens for a move only the
/// admin made. Why no connection is made: the keys and the Ollama token live in files <c>.env</c> named, gone after the
/// move, and the page needs the sealing key to hold them.
/// </para>
/// It runs beside the start, not in its way, and tries again while the database is out of reach; <see cref="EmbeddingsAccess"/>
/// also moves before its first read, so that no vault resolves against a page the move hasn't reached yet.
/// </summary>
public sealed class EmbeddingsCarryOver(IMongoDatabase db, ProviderStore store, IOptions<KumbuOptions> options, ILogger<EmbeddingsCarryOver> log)
    : BackgroundService
{
    public const string MarkerId = "embeddings-lock";

    private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(30);

    private readonly bool _locked = ProvidersAdminApi.Locked(options.Value)[Capabilities.Embeddings] is not null;

    private IMongoCollection<BsonDocument> Markers => db.GetCollection<BsonDocument>(ProviderStore.CollectionName);

    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                if (_locked) await RecordAsync(stopping);
                else await MoveAsync(stopping);
                return;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning(e, "Carrying search by meaning from .env to the page failed; trying again in {Seconds} s", RetryAfter.TotalSeconds);
            }

            await Task.Delay(RetryAfter, stopping);
        }
    }

    /// <summary>Locked only: records what <c>.env</c> sets, names and types only, never an address or a key file.</summary>
    public async Task RecordAsync(CancellationToken ct)
    {
        if (!_locked) return;
        var embeddings = options.Value.Embeddings;
        var aliases = new BsonDocument();
        foreach (var (name, provider) in embeddings.Offered.OrderBy(p => p.Key, StringComparer.Ordinal))
        {
            var type = embeddings.Ollama.On ? OllamaOptions.Name
                : ProviderTypes.All.FirstOrDefault(t => EmbeddingPresets.Matches(t.Id, provider))?.Id;
            if (type is not null) aliases[name] = type;
        }

        // The default under its own name, which the vaults that followed it carry in their vectors' model key; the page
        // reads it as its type through the names (EmbeddingsPage.Name). Without a type's preset, the internal model.
        var fallback = aliases.Contains(embeddings.EffectiveDefault) ? embeddings.EffectiveDefault : EmbeddingProviders.Internal;
        await Markers.UpdateOneAsync(
            new BsonDocument("_id", MarkerId),
            new BsonDocument("$set", new BsonDocument
            {
                { "kind", "marker" }, { "scope", "instance" }, { "locked", true }, { "aliases", aliases }, { "default", fallback }, { "byok", embeddings.ByokOffered },
            }),
            new UpdateOptions { IsUpsert = true }, ct);
    }

    /// <summary>
    /// Unlocked only: carries a locked start's default and own keys, once. The marker is let go last, as the store's seeds
    /// are: a crash in between is completed by the next start, and a server that finds it let go knows the page holds
    /// what it carried. Two servers moving at once write the same values. The names and the default stay in the marker for <see cref="ReadNamesAsync"/>.
    /// </summary>
    public async Task MoveAsync(CancellationToken ct)
    {
        if (_locked) return;
        var marker = await Markers.Find(new BsonDocument { { "_id", MarkerId }, { "locked", true } }).FirstOrDefaultAsync(ct);
        if (marker is null) return;

        var view = await store.ReadAsync(ct);
        var fallback = marker.GetValue("default", EmbeddingProviders.Internal).AsString;
        // A recorded name, or a type itself (a marker recorded before the names were).
        var names = marker.GetValue("aliases", new BsonDocument()) as BsonDocument ?? [];
        if (fallback != EmbeddingProviders.Internal && (ProviderTypes.Find(fallback) is not null || names.Contains(fallback))
            && view.Capabilities.GetValueOrDefault(Capabilities.Embeddings)?.DefaultConnection is null)
        {
            await store.SetCapabilityAsync(Capabilities.Embeddings, c =>
            {
                if (c.DefaultConnection is null) c.LegacyDefault = fallback;
            }, ct);
        }

        if (marker.GetValue("byok", false).AsBoolean)
        {
            foreach (var c in view.Connections.Where(c => c.Type == "tensorx" && c.Rows.TryGetValue(Capabilities.Embeddings, out var row) && !row.Own))
                await store.ChangeAsync(c.Id, d => d.Rows[Capabilities.Embeddings].Own = true, ct);
        }

        var claimed = await Markers.FindOneAndUpdateAsync(
            new BsonDocument { { "_id", MarkerId }, { "locked", true } },
            new BsonDocument("$set", new BsonDocument("locked", false)), cancellationToken: ct);
        if (claimed is not null) log.LogInformation("Carried search by meaning from .env to the page (default {Default})", fallback);
    }

    /// <summary>The stored vault names the page reads as a provider type (the last locked start's presets), and the
    /// default <c>.env</c> had under its own name, kept after the move (<see cref="EmbeddingsPage.CarriedDefault"/>);
    /// empty and null without a locked start before.</summary>
    public static async Task<(FrozenDictionary<string, string> Aliases, string? Default)> ReadNamesAsync(IMongoDatabase db, CancellationToken ct)
    {
        var marker = await db.GetCollection<BsonDocument>(ProviderStore.CollectionName)
            .Find(new BsonDocument("_id", MarkerId)).FirstOrDefaultAsync(ct);
        var carried = marker?.GetValue("default", BsonNull.Value) is { IsString: true } d && d.AsString != EmbeddingProviders.Internal ? d.AsString : null;
        if (marker?.GetValue("aliases", BsonNull.Value) is not BsonDocument aliases) return (FrozenDictionary<string, string>.Empty, carried);
        return (aliases.Where(a => a.Value.IsString && ProviderTypes.Find(a.Value.AsString) is { } t && t.Capabilities.Contains(Capabilities.Embeddings))
            .ToFrozenDictionary(a => a.Name, a => a.Value.AsString, StringComparer.Ordinal), carried);
    }
}
