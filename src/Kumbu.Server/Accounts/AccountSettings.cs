// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using MongoDB.Driver;

namespace Kumbu.Server.Accounts;

/// <summary>
/// A person's settings that follow her from device to device (account settings design §3): a value never chosen is null;
/// <see cref="TreeOrders"/> by the vault's id; <see cref="DiscoveriesSeen"/> the hashes of the discoveries she opened, the
/// newest last; <see cref="ProvidersTold"/> the outside providers she said her text may go to on the server's key, by type
/// (ADR 0228).
/// </summary>
public sealed record AccountSettingsState(
    string? Language, string? Voice, string? SkinTone, string? CsvDelimiter, bool? AutoRefresh,
    IReadOnlyDictionary<string, string> TreeOrders, IReadOnlyList<string> DiscoveriesSeen, IReadOnlyList<string> ProvidersTold)
{
    public static readonly AccountSettingsState Default = new(null, null, null, null, null, new Dictionary<string, string>(), [], []);
}

/// <summary>What a write changes: a value given (null clears it) or left out; <see cref="TreeOrders"/> by the vault's id,
/// null removing one's order; <see cref="DiscoveriesSeen"/> the hashes, <see cref="ProvidersTold"/> the providers to add.</summary>
public sealed record AccountSettingsChange(
    Kumbu.Core.Board.Optional<string?> Language = default,
    Kumbu.Core.Board.Optional<string?> Voice = default,
    Kumbu.Core.Board.Optional<string?> SkinTone = default,
    Kumbu.Core.Board.Optional<string?> CsvDelimiter = default,
    Kumbu.Core.Board.Optional<bool?> AutoRefresh = default,
    IReadOnlyDictionary<string, string?>? TreeOrders = null, IReadOnlyList<string>? DiscoveriesSeen = null, IReadOnlyList<string>? ProvidersTold = null);

/// <summary>
/// A person's settings that follow her (account settings design §4): one record on her user document, sealed under a key
/// derived from the user key as her vault icons are (<see cref="VaultIcons"/>), since the tree orders name vaults and the
/// discoveries are hashes of paths. After a rotation of the user key it no longer opens, and every setting is back to its
/// default.
/// </summary>
public sealed class AccountSettings(IMongoDatabase db, ILogger<AccountSettings> log)
{
    /// <summary>The discoveries kept, the oldest going first, as the device kept them.</summary>
    public const int MaxDiscoveries = 500;

    private const string SealedLabel = "kumbu/v1/account-settings";

    // A write retries a few times over another device's: each changes only the fields it names, so neither undoes the other.
    private const int Attempts = 3;

    private static readonly HashSet<string> Languages =
        ["system", "en", "de", "fr", "es", "it", "uk", "bg", "ja", "pt-BR", "ko", "zh-TW", "sw"];

    private static readonly HashSet<string> SkinTones = ["none", "light", "medium-light", "medium", "medium-dark", "dark"];

    private static readonly HashSet<string> CsvDelimiters = [";", ",", "\t"];

    private static readonly HashSet<string> TreeOrderValues = ["name", "name-desc", "changed", "changed-asc", "created", "created-asc"];

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    /// <summary>For tests: runs between reading the settings and writing them.</summary>
    internal Func<Task>? BeforeWrite { get; set; }

    /// <summary>Her settings; the defaults for a user who is gone, and when they don't open.</summary>
    public async Task<AccountSettingsState> ReadAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.AccountSettingsSealed).FirstOrDefaultAsync(ct);
        return Open(userId, userKey, stored);
    }

    /// <summary>
    /// Applies <paramref name="change"/> and keeps the tree orders of <paramref name="keptVaultIds"/>, the vaults the session
    /// lists and those it hides; an order of any other vault, gone or no longer hers, is dropped. Only under the
    /// <paramref name="userKey"/> in force (<see cref="CredentialsChangedException"/> if not), and conditional on the stored
    /// record being the one read, tried again a few times over a concurrent write (<see cref="AccountSettingsConflictException"/>
    /// after that). Answers her settings as written.
    /// </summary>
    public async Task<AccountSettingsState> UpdateAsync(
        string userId, byte[] userKey, AccountSettingsChange change, IReadOnlySet<string> keptVaultIds, CancellationToken ct)
    {
        var keyId = UserCatalog.KeyId(userKey, userId);
        var f = Builders<UserDocument>.Filter;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var user = await Users.Find(u => u.Id == userId).Project(u => new { u.KeyId, u.AccountSettingsSealed }).FirstOrDefaultAsync(ct);
            if (user is null || !CryptographicOperations.FixedTimeEquals(user.KeyId, keyId)) throw new CredentialsChangedException();
            var state = Apply(Open(userId, userKey, user.AccountSettingsSealed), change, keptVaultIds);
            var sealedState = IsDefault(state) ? null : Seal(userId, userKey, state);

            if (BeforeWrite is { } hook) await hook();
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, keyId) & f.Eq(u => u.AccountSettingsSealed, user.AccountSettingsSealed),
                Builders<UserDocument>.Update.Set(u => u.AccountSettingsSealed, sealedState),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return state;
        }

        throw new AccountSettingsConflictException();
    }

    public static bool IsLanguage(string language) => Languages.Contains(language);

    /// <summary>A voice id of her voice account: 1 to 64 letters and digits.</summary>
    public static bool IsVoice(string voice) => voice.Length is >= 1 and <= 64 && voice.All(char.IsAsciiLetterOrDigit);

    public static bool IsSkinTone(string skinTone) => SkinTones.Contains(skinTone);

    public static bool IsCsvDelimiter(string delimiter) => CsvDelimiters.Contains(delimiter);

    public static bool IsTreeOrder(string order) => TreeOrderValues.Contains(order);

    /// <summary>A discovery's 32-bit FNV-1a hash in base 36, as the web app writes it: 1 to 7 digits and lower-case letters.</summary>
    public static bool IsDiscovery(string hash) =>
        hash.Length is >= 1 and <= 7 && hash.All(c => char.IsAsciiDigit(c) || char.IsAsciiLetterLower(c));

    /// <summary>A provider outside this server: any type but the admin's own endpoint.</summary>
    public static bool IsOutsideProvider(string provider) => Providers.ProviderTypes.Find(provider) is { Endpoint: false };

    private static AccountSettingsState Apply(AccountSettingsState state, AccountSettingsChange change, IReadOnlySet<string> keptVaultIds)
    {
        var orders = state.TreeOrders.Where(o => keptVaultIds.Contains(o.Key)).ToDictionary(StringComparer.Ordinal);
        foreach (var (vaultId, order) in change.TreeOrders ?? new Dictionary<string, string?>())
        {
            if (order is null) orders.Remove(vaultId);
            else orders[vaultId] = order;
        }

        var seen = state.DiscoveriesSeen.ToList();
        var known = seen.ToHashSet(StringComparer.Ordinal);
        seen.AddRange((change.DiscoveriesSeen ?? []).Where(known.Add));

        return new AccountSettingsState(
            change.Language.IsGiven ? change.Language.Value : state.Language,
            change.Voice.IsGiven ? change.Voice.Value : state.Voice,
            change.SkinTone.IsGiven ? change.SkinTone.Value : state.SkinTone,
            change.CsvDelimiter.IsGiven ? change.CsvDelimiter.Value : state.CsvDelimiter,
            change.AutoRefresh.IsGiven ? change.AutoRefresh.Value : state.AutoRefresh,
            orders,
            seen.Count > MaxDiscoveries ? seen[^MaxDiscoveries..] : seen,
            [.. state.ProvidersTold.Union(change.ProvidersTold ?? [], StringComparer.Ordinal)]);
    }

    private static bool IsDefault(AccountSettingsState state) =>
        state is { Language: null, Voice: null, SkinTone: null, CsvDelimiter: null, AutoRefresh: null, TreeOrders.Count: 0, DiscoveriesSeen.Count: 0, ProvidersTold.Count: 0 };

    /// <summary>The settings in <paramref name="sealedState"/>; the defaults for none, and the defaults (logged by the
    /// exception's type) when they don't open or don't parse: after a rotation of the user key, or tampering with the database.</summary>
    private AccountSettingsState Open(string userId, byte[] userKey, byte[]? sealedState)
    {
        if (sealedState is null) return AccountSettingsState.Default;
        try
        {
            var state = JsonSerializer.Deserialize<AccountSettingsState>(VaultCrypto.Open(Key(userId, userKey), sealedState, Context(userId)), Json);
            // The providers came later: a record from before has none.
            if (state is { TreeOrders: not null, DiscoveriesSeen: not null }) return state with { ProvidersTold = state.ProvidersTold ?? [] };
            log.LogWarning("The account settings of user {UserId} do not open: {Reason}; they are back to their defaults", userId, nameof(JsonException));
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            log.LogWarning("The account settings of user {UserId} do not open: {Reason}; they are back to their defaults", userId, e.GetType().Name);
        }

        return AccountSettingsState.Default;
    }

    private static byte[] Seal(string userId, byte[] userKey, AccountSettingsState state) =>
        VaultCrypto.Seal(Key(userId, userKey), JsonSerializer.SerializeToUtf8Bytes(state, Json), Context(userId));

    private static byte[] Key(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, SealedLabel, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"account-settings:{userId}";
}

/// <summary>Other writes kept changing the settings while this one tried; nothing was written.</summary>
public sealed class AccountSettingsConflictException() : Exception("Your settings changed elsewhere; try again.");
