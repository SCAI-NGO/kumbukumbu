// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Voice;

/// <summary>
/// The person's own ElevenLabs key (voice spec, decision 3), on their user document, sealed under a key derived from the
/// user key as the TensorX key is (<see cref="EmbeddingsKeys"/>), and sealed again when the user key changes
/// (<see cref="UserKeyRotation"/>). Only the server opens it, to mint tokens with it.
/// </summary>
public sealed class VoiceKeys(IMongoDatabase db, ILogger<VoiceKeys> log)
{
    private const string Label = "kumbu/v1/voice-key";

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>Their key; null for none, or when it doesn't open (logged by the exception's type only).</summary>
    public async Task<string?> GetAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var saved = await Users.Find(u => u.Id == userId).Project(u => u.VoiceKey).FirstOrDefaultAsync(ct);
        var key = Open(userId, userKey, saved, out var failure);
        if (failure is not null) log.LogWarning("The voice key of user {UserId} does not open: {Reason}", userId, failure);
        return key;
    }

    /// <summary>Saves their key, or with null removes it; only while <paramref name="userKey"/> is the one in force
    /// (<see cref="CredentialsChangedException"/> otherwise), so a key sealed under a key a rotation just replaced is never written.</summary>
    public async Task SetAsync(string userId, byte[] userKey, string? key, CancellationToken ct)
    {
        var f = Builders<UserDocument>.Filter;
        var u = Builders<UserDocument>.Update;
        var written = await Users.UpdateOneAsync(
            f.Eq(d => d.Id, userId) & f.Eq(d => d.KeyId, UserCatalog.KeyId(userKey, userId)),
            key is null ? u.Unset(d => d.VoiceKey) : u.Set(d => d.VoiceKey, Seal(userId, userKey, key)),
            cancellationToken: ct);
        if (written.MatchedCount == 0) throw new CredentialsChangedException();
    }

    internal static string? Open(string userId, byte[] userKey, byte[]? sealedKey, out string? failure)
    {
        failure = null;
        if (sealedKey is null) return null;
        try
        {
            return Encoding.UTF8.GetString(VaultCrypto.Open(SealKey(userId, userKey), sealedKey, Context(userId)));
        }
        catch (CryptographicException e)
        {
            failure = e.GetType().Name;
            return null;
        }
    }

    internal static byte[] Seal(string userId, byte[] userKey, string key) =>
        VaultCrypto.Seal(SealKey(userId, userKey), Encoding.UTF8.GetBytes(key), Context(userId));

    private static byte[] SealKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"voice-key:{userId}";
}
