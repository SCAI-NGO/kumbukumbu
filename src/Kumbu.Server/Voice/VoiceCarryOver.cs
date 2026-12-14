// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Providers;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Voice;

/// <summary>
/// Carries each person's voice allowances to the page's budgets (<c>voiceCharacters</c> to <c>budgets.read</c>,
/// <c>voiceMinutes</c> to <c>budgets.dictate</c>, −1 staying −1) where the page has none, whenever voice leaves
/// <c>KUMBU_VOICE=true</c>: at every unlock, not once, because an admin who went back to <c>.env</c> and set allowances
/// there expects them on the page when she leaves it again. The legacy fields stay, for the locked path. The server's
/// defaults (<c>KUMBU_VOICE_TTS_CHARACTERS</c>, <c>_STT_MINUTES</c>) belong to the locked family (ADR 0197) and aren't
/// carried. A marker in <c>providers</c> remembers whether the last start was locked. It runs beside the start, not in
/// its way: while the database is out of reach the server still starts, and the carry-over tries again.
/// </summary>
public sealed class VoiceCarryOver(IMongoDatabase db, IOptions<KumbuOptions> options, ILogger<VoiceCarryOver> log) : BackgroundService
{
    private const string MarkerId = "voice-lock";

    private static readonly TimeSpan RetryAfter = TimeSpan.FromSeconds(30);

    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                await RunAsync(stopping);
                return;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogWarning(e, "Carrying voice allowances to the page's budgets failed; trying again in {Seconds} s", RetryAfter.TotalSeconds);
            }

            await Task.Delay(RetryAfter, stopping);
        }
    }

    public async Task RunAsync(CancellationToken ct)
    {
        var markers = db.GetCollection<BsonDocument>(ProviderStore.CollectionName);
        var locked = options.Value.Voice.Enabled;
        if (!locked)
        {
            var marker = await markers.Find(new BsonDocument("_id", MarkerId)).FirstOrDefaultAsync(ct);
            if (marker is null || marker.GetValue("locked", false).AsBoolean)
            {
                await CopyAsync("voiceCharacters", "read", ct);
                await CopyAsync("voiceMinutes", "dictate", ct);
            }
        }

        await markers.UpdateOneAsync(
            new BsonDocument("_id", MarkerId),
            new BsonDocument { { "$set", new BsonDocument { { "kind", "marker" }, { "locked", locked } } } },
            new UpdateOptions { IsUpsert = true }, ct);
    }

    private async Task CopyAsync(string from, string capability, CancellationToken ct)
    {
        var to = "budgets." + capability;
        var result = await db.GetCollection<BsonDocument>("users").UpdateManyAsync(
            new BsonDocument { { from, new BsonDocument("$exists", true) }, { to, new BsonDocument("$exists", false) } },
            Builders<BsonDocument>.Update.Pipeline(new BsonDocumentStagePipelineDefinition<BsonDocument, BsonDocument>([new BsonDocument("$set", new BsonDocument(to, "$" + from))])), cancellationToken: ct);
        if (result.ModifiedCount > 0) log.LogInformation("Carried {Count} voice allowances to the {Capability} budget", result.ModifiedCount, capability);
    }
}
