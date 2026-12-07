// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>
/// A person's icon for each of her vaults (vault icons design §3): one emoji per vault, hers alone, as her own name for a
/// vault shared with her is. Kept on her user document as one map from the vault's id to the emoji, sealed under a key
/// derived from the user key as her favourites are (<see cref="Favourites"/>), so it tells nothing of her vaults to whoever
/// reads the database, and after a rotation of the user key no longer opens and is gone.
/// </summary>
public sealed class VaultIcons(IMongoDatabase db, ILogger<VaultIcons> log)
{
    /// <summary>The longest icon, in UTF-16 units: a family of four with skin tones is 35, a subdivision flag 14.</summary>
    public const int MaxLength = 48;

    private const string SealedLabel = "kumbu/v1/vault-icons";

    // A write retries a few times over another device's: each changes one vault's icon, so neither undoes the other.
    private const int Attempts = 3;

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>For tests: runs between reading the icons and writing them.</summary>
    internal Func<Task>? BeforeWrite { get; set; }

    /// <summary>Her icons by vault id; none for a user who is gone, and none when they don't open.</summary>
    public async Task<IReadOnlyDictionary<string, string>> ReadAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.VaultIconsSealed).FirstOrDefaultAsync(ct);
        return Open(userId, userKey, stored);
    }

    /// <summary>
    /// Gives <paramref name="vaultId"/> the icon <paramref name="icon"/>, or none for null, and keeps the others of
    /// <paramref name="keptVaultIds"/>, the vaults the session lists and those it hides; an entry of any other vault, gone
    /// or no longer hers, is dropped. Only under the <paramref name="userKey"/> in force (<see cref="CredentialsChangedException"/>
    /// if not), and conditional on the stored map being the one read, tried again a few times over a concurrent write
    /// (<see cref="VaultIconsConflictException"/> after that). Answers her icons as written.
    /// </summary>
    public async Task<IReadOnlyDictionary<string, string>> SetAsync(
        string userId, byte[] userKey, string vaultId, string? icon, IReadOnlySet<string> keptVaultIds, CancellationToken ct)
    {
        var keyId = UserCatalog.KeyId(userKey, userId);
        var f = Builders<UserDocument>.Filter;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var user = await Users.Find(u => u.Id == userId).Project(u => new { u.KeyId, u.VaultIconsSealed }).FirstOrDefaultAsync(ct);
            if (user is null || !CryptographicOperations.FixedTimeEquals(user.KeyId, keyId)) throw new CredentialsChangedException();
            var icons = Open(userId, userKey, user.VaultIconsSealed)
                .Where(e => keptVaultIds.Contains(e.Key) && e.Key != vaultId)
                .ToDictionary(StringComparer.Ordinal);
            if (icon is not null) icons[vaultId] = icon;
            var sealedMap = icons.Count == 0 ? null : Seal(userId, userKey, icons);

            if (BeforeWrite is { } hook) await hook();
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, keyId) & f.Eq(u => u.VaultIconsSealed, user.VaultIconsSealed),
                Builders<UserDocument>.Update.Set(u => u.VaultIconsSealed, sealedMap),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return icons;
        }

        throw new VaultIconsConflictException();
    }

    /// <summary>
    /// Whether <paramref name="icon"/> is one emoji: a single grapheme, at most <see cref="MaxLength"/> UTF-16 units, made
    /// of symbols, their modifiers and variation selectors, joiners and tag characters (a subdivision flag), and a keycap's
    /// digit, # or * before its enclosing keycap. Text, controls and anything else that could pass for a name are refused.
    /// </summary>
    public static bool IsEmoji(string icon)
    {
        if (icon.Length is 0 or > MaxLength || !icon.IsNormalized(NormalizationForm.FormC)) return false;
        if (new StringInfo(icon).LengthInTextElements != 1) return false;
        var keycap = icon.Contains('⃣');
        var symbol = false;
        foreach (var rune in icon.EnumerateRunes())
        {
            var category = Rune.GetUnicodeCategory(rune);
            if (category == UnicodeCategory.OtherSymbol || rune.Value is >= 0x1F1E6 and <= 0x1F1FF) symbol = true;
            else if (category is UnicodeCategory.ModifierSymbol or UnicodeCategory.NonSpacingMark or UnicodeCategory.EnclosingMark) continue;
            else if (rune.Value is 0x200D or >= 0xE0020 and <= 0xE007F) continue;
            else if (keycap && rune.Value is 0x23 or 0x2A or >= 0x30 and <= 0x39) symbol = true;
            else return false;
        }

        return symbol;
    }

    /// <summary>The icons in <paramref name="sealedMap"/>; none for none, and none (logged by the exception's type) when they
    /// don't open or don't parse: after a rotation of the user key, or tampering with the database.</summary>
    private Dictionary<string, string> Open(string userId, byte[] userKey, byte[]? sealedMap)
    {
        if (sealedMap is null) return [];
        try
        {
            var icons = JsonSerializer.Deserialize<Dictionary<string, string>>(VaultCrypto.Open(Key(userId, userKey), sealedMap, Context(userId)));
            if (icons is not null && icons.Values.All(v => v is not null)) return new Dictionary<string, string>(icons, StringComparer.Ordinal);
            log.LogWarning("The vault icons of user {UserId} do not open: {Reason}; they are gone", userId, nameof(JsonException));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            log.LogWarning("The vault icons of user {UserId} do not open: {Reason}; they are gone", userId, e.GetType().Name);
        }

        return [];
    }

    private static byte[] Seal(string userId, byte[] userKey, Dictionary<string, string> icons) =>
        VaultCrypto.Seal(Key(userId, userKey), JsonSerializer.SerializeToUtf8Bytes(icons), Context(userId));

    private static byte[] Key(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, SealedLabel, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"vault-icons:{userId}";
}

/// <summary>Other writes kept changing the icons while this one tried; nothing was written.</summary>
public sealed class VaultIconsConflictException() : Exception("Your vault icons changed elsewhere; try again.");
