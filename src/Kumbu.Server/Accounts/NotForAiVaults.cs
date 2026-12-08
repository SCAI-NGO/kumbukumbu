// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>
/// The vaults a person marked Not for AI for herself alone (ADR 0144), beside the owner's mark that holds for everyone:
/// their ids, sealed on her user document under a key derived from the user key, as her discreet vaults are
/// (<see cref="DiscreetVaults"/>), and sealed again when the user key changes. Logs name ids and exception types only.
/// </summary>
public sealed class NotForAiVaults(IMongoDatabase db, ILogger<NotForAiVaults> log)
{
    private const string ListLabel = "kumbu/v1/not-for-ai-vaults";
    private const int Attempts = 3;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>Her marked vault ids; none for none, and none (logged) when the list doesn't open.</summary>
    public async Task<IReadOnlySet<string>> ReadAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.NotForAiVaults).FirstOrDefaultAsync(ct);
        if (OpenList(userId, userKey, stored, out var failure) is { } ids) return ids;
        log.LogWarning("The Not for AI marks of user {UserId} do not open: {Reason}", userId, failure);
        return new HashSet<string>(StringComparer.Ordinal);
    }

    /// <summary>
    /// Marks <paramref name="vaultId"/> Not for AI for her, or clears her mark. Conditional on the list read (tried again
    /// up to three times over a concurrent mark, then <see cref="NotForAiConflictException"/>) and on
    /// <paramref name="userKey"/> being the one in force (<see cref="CredentialsChangedException"/> if not). A list that
    /// doesn't open starts afresh: it held nothing that can be read.
    /// </summary>
    public async Task SetAsync(string userId, byte[] userKey, string vaultId, bool notForAi, CancellationToken ct)
    {
        var keyId = UserCatalog.KeyId(userKey, userId);
        var f = Builders<UserDocument>.Filter;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var user = await Users.Find(u => u.Id == userId).Project(u => new { u.KeyId, u.NotForAiVaults }).FirstOrDefaultAsync(ct);
            if (user is null || !CryptographicOperations.FixedTimeEquals(user.KeyId, keyId)) throw new CredentialsChangedException();
            var ids = OpenList(userId, userKey, user.NotForAiVaults, out _)?.ToHashSet(StringComparer.Ordinal) ?? new HashSet<string>(StringComparer.Ordinal);
            if (notForAi ? !ids.Add(vaultId) : !ids.Remove(vaultId)) return;
            var unchanged = user.NotForAiVaults is null ? f.Eq(u => u.NotForAiVaults, null) : f.Eq(u => u.NotForAiVaults, user.NotForAiVaults);
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, keyId) & unchanged,
                Builders<UserDocument>.Update.Set(u => u.NotForAiVaults, SealList(userId, userKey, ids)),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return;
        }

        throw new NotForAiConflictException();
    }

    /// <summary>The ids in <paramref name="sealedList"/>: none for no list, null when it doesn't open or doesn't parse,
    /// with <paramref name="failure"/> the exception's type name, for the log.</summary>
    internal static IReadOnlySet<string>? OpenList(string userId, byte[] userKey, byte[]? sealedList, out string? failure)
    {
        failure = null;
        if (sealedList is null) return new HashSet<string>(StringComparer.Ordinal);
        try
        {
            var ids = JsonSerializer.Deserialize<string[]>(VaultCrypto.Open(ListKey(userId, userKey), sealedList, Context(userId)));
            if (ids is not null && !ids.Any(id => id is null)) return ids.ToHashSet(StringComparer.Ordinal);
            failure = nameof(JsonException);
            return null;
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            failure = e.GetType().Name;
            return null;
        }
    }

    /// <inheritdoc cref="OpenList(string, byte[], byte[], out string)"/>
    internal static IReadOnlySet<string>? OpenList(string userId, byte[] userKey, byte[]? sealedList) => OpenList(userId, userKey, sealedList, out _);

    internal static byte[] SealList(string userId, byte[] userKey, IEnumerable<string> ids) =>
        VaultCrypto.Seal(
            ListKey(userId, userKey),
            JsonSerializer.SerializeToUtf8Bytes(ids.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray()),
            Context(userId));

    private static byte[] ListKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, ListLabel, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"not-for-ai-vaults:{userId}";
}

/// <summary>Other writes kept changing the marks while this one tried; nothing was written.</summary>
public sealed class NotForAiConflictException() : Exception("Your Not for AI marks changed elsewhere; try again.");
