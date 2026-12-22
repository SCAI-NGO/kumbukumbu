// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Ai;
using Kumbu.Core.Crypto;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using MongoDB.Driver;

namespace Kumbu.Server.Ai;

/// <summary>
/// A person's AI actions state (AI actions spec §11.3, more AI providers spec §3): their provider keys by upstream id, the
/// level pins of their base configuration (none for Auto), the level last used per action, their Translate targets (most
/// recent first) and their personal glossary.
/// </summary>
public sealed record AiState(
    Dictionary<string, string> Keys,
    Dictionary<string, LevelPin> Levels,
    Dictionary<string, string> Remembered,
    List<string> Targets,
    List<GlossaryTerm> Glossary)
{
    /// <summary>The saved custom prompts run last, most recent first, by path (<c>/Work/Prompts/Minutes.md</c>).</summary>
    public List<string> RecentPrompts { get; init; } = [];

    /// <summary>The person's upstreams in their order, each switched on or off; a connected upstream missing here comes last, on.</summary>
    public List<AiUpstreamSetting> Upstreams { get; init; } = [];

    /// <summary>Their personal override of the levels per vault id; a level missing is Inherit.</summary>
    public Dictionary<string, Dictionary<string, LevelOverride>> VaultLevels { get; init; } = [];

    /// <summary>The prompts others can change that she accepted, latest first (ADR 0213).</summary>
    public List<AcceptedPrompt> Accepted { get; init; } = [];

    /// <summary>The key of each of her document jobs, by the job's id, in Base64 (ADR 0219).</summary>
    public Dictionary<string, string> DocumentKeys { get; init; } = [];

    /// <summary>Her acceptance of the prompt at <paramref name="path"/> of the vault, whatever its text is now.</summary>
    public AcceptedPrompt? AcceptanceOf(string vaultId, string path) => Accepted.FirstOrDefault(a => a.Vault == vaultId && a.Path == path);

    /// <summary>Accepts <paramref name="text"/> as the prompt at <paramref name="path"/>, in place of what was accepted there.
    /// Bounded, as it lies in the user document: the oldest acceptances go first, and of the texts the oldest, whose hash
    /// stays.</summary>
    public void Accept(string vaultId, string path, string text)
    {
        Accepted.RemoveAll(a => a.Vault == vaultId && a.Path == path);
        Accepted.Insert(0, new AcceptedPrompt(vaultId, path, VersionToken.Hash(text), text));
        if (Accepted.Count > AcceptedPrompt.MaxCount) Accepted.RemoveRange(AcceptedPrompt.MaxCount, Accepted.Count - AcceptedPrompt.MaxCount);
        var kept = 0;
        for (var i = 0; i < Accepted.Count; i++)
        {
            kept += Accepted[i].Text?.Length ?? 0;
            if (kept > AcceptedPrompt.MaxTexts) Accepted[i] = Accepted[i] with { Text = null };
        }
    }

    public static AiState Empty() => new([], [], [], [], []);
}

/// <summary>A prompt others can change, as she accepted it (ADR 0213): the vault's id, the note's path in it, the full
/// SHA-256 of its text, and the text itself, to show what changed since; null once older texts had to go.</summary>
public sealed record AcceptedPrompt(string Vault, string Path, string Hash, string? Text)
{
    public const int MaxCount = 200;

    /// <summary>The characters all accepted texts take together.</summary>
    public const int MaxTexts = 200_000;
}

/// <summary>
/// The person's AI actions state, one document sealed on their user document under a key derived from the user key, as the
/// voice and TensorX keys are, and sealed again when the user key changes (<see cref="UserKeyRotation"/>). The keys in it
/// are write-only: only their last four characters ever leave the server. Logs name ids and exception types only.
/// </summary>
public sealed class AiStore(IMongoDatabase db, ILogger<AiStore> log)
{
    private const string Label = "kumbu/v1/ai-state";
    private const int Attempts = 3;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        // Sealed and read only here: an accepted prompt in Japanese takes three bytes a character, not six.
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private IMongoCollection<UserDocument> Users { get; } = db.GetCollection<UserDocument>("users");

    public async Task<AiState> ReadAsync(string userId, byte[] userKey, CancellationToken ct)
    {
        var stored = await Users.Find(u => u.Id == userId).Project(u => u.AiState).FirstOrDefaultAsync(ct);
        var state = Open(userId, userKey, stored, out var failure);
        if (failure is not null) log.LogWarning("The AI actions state of user {UserId} does not open: {Reason}", userId, failure);
        return state ?? AiState.Empty();
    }

    /// <summary>
    /// Changes the state with <paramref name="change"/>, conditional on the state read (tried again up to three times over a
    /// concurrent change) and on <paramref name="userKey"/> being the one in force (<see cref="CredentialsChangedException"/>
    /// if not). A state that doesn't open starts afresh.
    /// </summary>
    public async Task<AiState> ChangeAsync(string userId, byte[] userKey, Action<AiState> change, CancellationToken ct)
    {
        var keyId = UserCatalog.KeyId(userKey, userId);
        var f = Builders<UserDocument>.Filter;
        for (var attempt = 0; attempt < Attempts; attempt++)
        {
            var user = await Users.Find(u => u.Id == userId).Project(u => new { u.KeyId, u.AiState }).FirstOrDefaultAsync(ct);
            if (user is null || !CryptographicOperations.FixedTimeEquals(user.KeyId, keyId)) throw new CredentialsChangedException();
            var state = Open(userId, userKey, user.AiState, out _) ?? AiState.Empty();
            change(state);
            var unchanged = user.AiState is null ? f.Eq(u => u.AiState, null) : f.Eq(u => u.AiState, user.AiState);
            var written = await Users.UpdateOneAsync(
                f.Eq(u => u.Id, userId) & f.Eq(u => u.KeyId, keyId) & unchanged,
                Builders<UserDocument>.Update.Set(u => u.AiState, Seal(userId, userKey, state)),
                cancellationToken: ct);
            if (written.MatchedCount == 1) return state;
        }

        throw new CredentialsChangedException();
    }

    internal static AiState? Open(string userId, byte[] userKey, byte[]? sealedState, out string? failure)
    {
        failure = null;
        if (sealedState is null) return null;
        try
        {
            var json = VaultCrypto.Open(SealKey(userId, userKey), sealedState, Context(userId));
            return JsonSerializer.Deserialize<AiState>(json, Json);
        }
        catch (Exception e) when (e is CryptographicException or JsonException)
        {
            failure = e.GetType().Name;
            return null;
        }
    }

    internal static byte[] Seal(string userId, byte[] userKey, AiState state) =>
        VaultCrypto.Seal(SealKey(userId, userKey), JsonSerializer.SerializeToUtf8Bytes(state, Json), Context(userId));

    private static byte[] SealKey(string userId, byte[] userKey) => VaultCrypto.Derive(userKey, Label, Encoding.UTF8.GetBytes(userId));

    private static string Context(string userId) => $"ai-state:{userId}";
}
