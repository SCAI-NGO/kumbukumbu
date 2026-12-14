// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.Accounts;
using Microsoft.Extensions.Options;
using MongoDB.Bson.Serialization.Attributes;
using MongoDB.Driver;

namespace Kumbu.Server.Voice;

/// <summary>What a person used of voice in one calendar month (UTC): ElevenLabs characters read, seconds of dictation
/// granted. <c>_id</c> is <c>&lt;user id&gt;:&lt;yyyy-MM&gt;</c>.</summary>
public sealed class VoiceUsageDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("characters")]
    public long Characters { get; set; }

    [BsonElement("seconds")]
    public long Seconds { get; set; }
}

/// <summary>This month's use and allowance; an allowance of null means no limit.</summary>
public sealed record VoiceUsageView(long Characters, long? CharactersAllowed, long Seconds, long? SecondsAllowed);

/// <summary>The person has used up this month's allowance.</summary>
public sealed class VoiceQuotaSpentException(string message) : Exception(message);

/// <summary>
/// The monthly allowances where the operator pays (voice spec, decision 11): reading in ElevenLabs characters, dictation
/// in seconds. Each person's from <see cref="UserDocument.VoiceCharacters"/> and <see cref="UserDocument.VoiceMinutes"/>,
/// else the server's default; <see cref="Unlimited"/> or a default of 0 means none. Nothing is counted for own keys.
/// </summary>
public sealed class VoiceUsage(IMongoDatabase db, IOptions<KumbuOptions> options, TimeProvider time)
{
    public const long Unlimited = -1;

    public const string CharactersSpent = "You have used this month's reading aloud; it starts again next month.";
    public const string MinutesSpent = "You have used this month's dictation; it starts again next month.";

    /// <summary>A dictation's session under a quota, charged whole when its token is minted.</summary>
    public const int QuotaSessionSeconds = 120;

    /// <summary>A shorter rest of the month's minutes isn't worth a session.</summary>
    private const long MinSessionSeconds = 10;

    private IMongoCollection<VoiceUsageDocument> Usage { get; } = db.GetCollection<VoiceUsageDocument>("voiceUsage");

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    private VoiceOptions Voice => options.Value.Voice;

    /// <summary>Whether allowances apply at all: only while everyone uses the operator's key.</summary>
    public bool Metered => Voice.HasOperatorKey;

    private string Month => time.GetUtcNow().ToString("yyyy-MM", System.Globalization.CultureInfo.InvariantCulture);

    private string Id(string userId) => $"{userId}:{Month}";

    public async Task<VoiceUsageView?> ViewAsync(string userId, CancellationToken ct)
    {
        if (!Metered) return null;
        var (characters, seconds) = await AllowedAsync(userId, ct);
        var used = await Usage.Find(u => u.Id == Id(userId)).FirstOrDefaultAsync(ct);
        return new VoiceUsageView(used?.Characters ?? 0, characters, used?.Seconds ?? 0, seconds);
    }

    /// <summary>Before a block is read: refused once the month's characters are spent. The block's cost is only known
    /// from ElevenLabs' answer, so the last block of a month may go over by up to its length.</summary>
    public async Task CheckCharactersAsync(string userId, CancellationToken ct)
    {
        if (!Metered || (await AllowedAsync(userId, ct)).Characters is not { } allowed) return;
        var used = await Usage.Find(u => u.Id == Id(userId)).Project(u => u.Characters).FirstOrDefaultAsync(ct);
        if (used >= allowed) throw new VoiceQuotaSpentException(CharactersSpent);
    }

    public async Task AddCharactersAsync(string userId, long characters, CancellationToken ct)
    {
        if (!Metered || characters <= 0) return;
        await Usage.UpdateOneAsync(
            u => u.Id == Id(userId),
            Builders<VoiceUsageDocument>.Update.SetOnInsert(u => u.User, userId).Inc(u => u.Characters, characters),
            new UpdateOptions { IsUpsert = true }, ct);
    }

    /// <summary>The seconds a new dictation session gets, charged now: the server can't hear when it ends and doesn't take
    /// the browser's word for it. Without a quota, <see cref="VoiceOptions.MaxDictationSeconds"/> and nothing charged.</summary>
    public async Task<int> GrantSecondsAsync(string userId, CancellationToken ct)
    {
        if (!Metered || (await AllowedAsync(userId, ct)).Seconds is not { } allowed) return Voice.MaxDictationSeconds;
        for (var attempt = 0; attempt < 3; attempt++)
        {
            var used = await Usage.Find(u => u.Id == Id(userId)).Project(u => (long?)u.Seconds).FirstOrDefaultAsync(ct);
            // A document that reading created has no seconds yet: that counts as 0, and equality on 0 doesn't match it.
            var unset = Builders<VoiceUsageDocument>.Filter.Or(
                Builders<VoiceUsageDocument>.Filter.Eq(u => u.Seconds, 0), Builders<VoiceUsageDocument>.Filter.Exists("seconds", false));
            var grant = Math.Min(QuotaSessionSeconds, allowed - (used ?? 0));
            if (grant < MinSessionSeconds) throw new VoiceQuotaSpentException(MinutesSpent);
            // Charged only if nobody else charged meanwhile: two sessions at once can't overdraw.
            var update = Builders<VoiceUsageDocument>.Update.SetOnInsert(u => u.User, userId).Inc(u => u.Seconds, grant);
            try
            {
                var id = Builders<VoiceUsageDocument>.Filter.Eq(u => u.Id, Id(userId));
                var result = used is > 0
                    ? await Usage.UpdateOneAsync(id & Builders<VoiceUsageDocument>.Filter.Eq(u => u.Seconds, used), update, cancellationToken: ct)
                    : await Usage.UpdateOneAsync(id & unset, update, new UpdateOptions { IsUpsert = true }, ct);
                if (result.MatchedCount > 0 || result.UpsertedId is not null) return (int)grant;
            }
            catch (MongoWriteException e) when (e.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                // Inserted by another request at the same moment: read again.
            }
        }

        throw new VoiceQuotaSpentException(MinutesSpent);
    }

    /// <summary>This person's allowances: characters, and seconds of dictation; null for no limit.</summary>
    private async Task<(long? Characters, long? Seconds)> AllowedAsync(string userId, CancellationToken ct)
    {
        var own = await Users.Find(u => u.Id == userId).Project(u => new { u.VoiceCharacters, u.VoiceMinutes }).FirstOrDefaultAsync(ct);
        var characters = own?.VoiceCharacters ?? (Voice.TtsCharacters > 0 ? Voice.TtsCharacters : Unlimited);
        var minutes = own?.VoiceMinutes ?? (Voice.SttMinutes > 0 ? Voice.SttMinutes : Unlimited);
        return (characters < 0 ? null : characters, minutes < 0 ? null : minutes * 60);
    }

    /// <summary>Every person's own allowances and this month's use, for Admin › Users.</summary>
    public async Task<Dictionary<string, (long? Characters, long? Minutes, long UsedCharacters, long UsedSeconds)>> ListAsync(CancellationToken ct)
    {
        var month = Month;
        var used = (await Usage.Find(u => u.Id.EndsWith(":" + month)).ToListAsync(ct)).ToDictionary(u => u.User);
        var users = await Users.Find(FilterDefinition<UserDocument>.Empty).Project(u => new { u.Id, u.VoiceCharacters, u.VoiceMinutes }).ToListAsync(ct);
        return users.ToDictionary(u => u.Id, u => (u.VoiceCharacters, u.VoiceMinutes, used.GetValueOrDefault(u.Id)?.Characters ?? 0, used.GetValueOrDefault(u.Id)?.Seconds ?? 0));
    }

    /// <summary>Sets a person's own allowances: null for the default, <see cref="Unlimited"/>, or a number; false without such a user.</summary>
    public async Task<bool> SetAsync(string userId, long? characters, long? minutes, CancellationToken ct)
    {
        var u = Builders<UserDocument>.Update;
        var update = u.Combine(
            characters is { } c ? u.Set(d => d.VoiceCharacters, c) : u.Unset(d => d.VoiceCharacters),
            minutes is { } m ? u.Set(d => d.VoiceMinutes, m) : u.Unset(d => d.VoiceMinutes));
        return (await Users.UpdateOneAsync(d => d.Id == userId, update, cancellationToken: ct)).MatchedCount > 0;
    }
}
