// SPDX-License-Identifier: AGPL-3.0-or-later
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace Kumbu.Server.Accounts;

public static class Roles
{
    /// <summary>Exactly one; can't be removed, demoted or deactivated.</summary>
    public const string PrimaryAdmin = "primary_admin";
    public const string Admin = "admin";
    public const string User = "user";

    public static bool IsKnown(string role) => role is PrimaryAdmin or Admin or User;
}

/// <summary><paramref name="ProviderPicks"/>, <paramref name="Budgets"/>: as on <see cref="UserDocument"/>; never sent to the browser.</summary>
public sealed record User(
    string Id, string Username, string Display, string Role, bool Active, DateTime CreatedAt, DateTime? LastSignInAt, DateTime? PreviousSignInAt,
    bool TwoFactor = false, [property: System.Text.Json.Serialization.JsonIgnore] IReadOnlyList<string>? ProviderPicks = null,
    [property: System.Text.Json.Serialization.JsonIgnore] IReadOnlyDictionary<string, long>? Budgets = null);

/// <summary>A user (collection <c>users</c>). Nothing here is secret; the user key lives only in the slots.</summary>
[BsonIgnoreExtraElements]
public sealed class UserDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    /// <summary>Lower case, with a unique index: "Chris" and "chris" are one user.</summary>
    [BsonElement("username")]
    public string Username { get; set; } = "";

    /// <summary>The admin's say for this person on which mount vaults she may make, by kind (<see cref="Vaults.VaultKinds"/>);
    /// a kind absent follows the server's setting (<see cref="Wikipedia.MountPolicy"/>).</summary>
    [BsonElement("mounts"), BsonIgnoreIfNull]
    public Dictionary<string, bool>? Mounts { get; set; }

    /// <summary>Her Wikipedia languages in her order (mount vaults design §4.2), plain, as her time zone is: they name no
    /// vault. Null until she chooses (<see cref="Wikipedia.WikipediaLanguagesSetting"/>).</summary>
    [BsonElement("wikipediaLanguages"), BsonIgnoreIfNull]
    public string[]? WikipediaLanguages { get; set; }

    /// <summary>The username as typed at sign-up.</summary>
    [BsonElement("display")]
    public string Display { get; set; } = "";

    [BsonElement("role")]
    public string Role { get; set; } = "";

    [BsonElement("active")]
    public bool Active { get; set; }

    /// <summary>Identifies the user key (HKDF of it), so a key handed in can be checked without any credential.</summary>
    [BsonElement("keyId")]
    public byte[] KeyId { get; set; } = [];

    /// <summary>The public key of the user's keypair (collab design §5.1), an uncompressed P-256 point; null until it is
    /// created. Never what a member slot is wrapped to: that comes from the private key, or a membership's pin.</summary>
    [BsonElement("publicKey"), BsonIgnoreIfNull]
    public byte[]? PublicKey { get; set; }

    /// <summary>The private key, sealed under a key from the user key, bound to the user and <see cref="PublicKey"/>
    /// (<see cref="Sharing.MemberKeys"/>).</summary>
    [BsonElement("privateKey"), BsonIgnoreIfNull]
    public byte[]? PrivateKey { get; set; }

    /// <summary>The ML-KEM-768 encapsulation key beside <see cref="PublicKey"/> (ADR 0149); null until it is created, at
    /// the first sign-in after 1.0.0 for an account from before. Never what a member slot is wrapped to, as above.</summary>
    [BsonElement("kemPublicKey"), BsonIgnoreIfNull]
    public byte[]? KemPublicKey { get; set; }

    /// <summary>The ML-KEM-768 seed, sealed under the same key as <see cref="PrivateKey"/>, bound to the user and both
    /// public keys (<see cref="Sharing.MemberKeys"/>).</summary>
    [BsonElement("kemPrivateKey"), BsonIgnoreIfNull]
    public byte[]? KemPrivateKey { get; set; }

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }

    /// <summary>The latest visit: a sign-in, or the first request of a remembered session after half an hour without one.</summary>
    [BsonElement("lastSignInAt"), BsonIgnoreIfNull]
    public DateTime? LastSignInAt { get; set; }

    /// <summary>The previous visit, as <see cref="LastSignInAt"/>.</summary>
    [BsonElement("previousSignInAt"), BsonIgnoreIfNull]
    public DateTime? PreviousSignInAt { get; set; }

    /// <summary>When the password last changed (also by recovery); sessions started before it are refused.</summary>
    [BsonElement("credentialsChangedAt"), BsonIgnoreIfNull]
    public DateTime? CredentialsChangedAt { get; set; }

    /// <summary>How many API keys the user has created. Each creation increments it in the key's transaction, a
    /// real write to this document, so that it conflicts with a concurrent credentials change (see
    /// <see cref="ApiKeys.CreateAsync"/>).</summary>
    [BsonElement("keysCreated")]
    public long KeysCreated { get; set; }

    /// <summary>How many connections the user has created; incremented in each connection's transaction, for the same
    /// reason as <see cref="KeysCreated"/>, and so that a key and a connection made with one name at once conflict
    /// (see <see cref="Connections.CreateAsync"/>).</summary>
    [BsonElement("connectionsCreated")]
    public long ConnectionsCreated { get; set; }

    /// <summary>The storage override an admin set (WebDAV design §3.10, §4), in the clear as the role is: null for the
    /// default (<c>KUMBU_QUOTA_DEFAULT</c>), −1 for unlimited, else bytes; 0 refuses every write that adds data.</summary>
    [BsonElement("quota"), BsonIgnoreIfNull]
    public long? Quota { get; set; }

    /// <summary>How many WebDAV shares the user has created; incremented in each share's transaction, for the same
    /// reason as <see cref="KeysCreated"/> (see <see cref="DavShares.CreateAsync"/>).</summary>
    [BsonElement("sharesCreated")]
    public long SharesCreated { get; set; }

    /// <summary>How many vaults the user has created; incremented in each vault's transaction, for the same reason
    /// as <see cref="KeysCreated"/>: a concurrent deletion of the account conflicts with it.</summary>
    [BsonElement("vaultsCreated")]
    public long VaultsCreated { get; set; }

    /// <summary>How many times the user changed a connection's rights; incremented in each change's transaction, a real
    /// write to this document, so that it conflicts with a concurrent deletion of one of the vaults (<see cref="VaultsDeleted"/>).</summary>
    [BsonElement("connectionsChanged")]
    public long ConnectionsChanged { get; set; }

    /// <summary>How many deletions took vaults of the user; incremented in each deletion's transaction, so that an API
    /// key or connection created, or a connection changed, at the same time conflicts with it and, retried, finds the vault gone
    /// (<see cref="Vaults.VaultCatalog.RequireVaultsAsync"/>).</summary>
    [BsonElement("vaultsDeleted")]
    public long VaultsDeleted { get; set; }

    /// <summary>How many times the user was made a member of a vault; incremented in each acceptance's transaction,
    /// conditioned on the user key's id, so that a concurrent deletion of the account or a rotation of the user key
    /// conflicts with it (collab design §13 M8).</summary>
    [BsonElement("membershipsAccepted")]
    public long MembershipsAccepted { get; set; }

    /// <summary>How many sessions the user has started; incremented in each session's transaction, likewise.</summary>
    [BsonElement("sessionsStarted")]
    public long SessionsStarted { get; set; }

    /// <summary>When a mirror slot was last made (<see cref="MirrorSlots"/>): written in its transaction, so that two made at
    /// once, or one made while the account is deleted or its key rotated, conflict.</summary>
    [BsonElement("mirrorSlotsAt"), BsonIgnoreIfNull]
    public DateTime? MirrorSlotsAt { get; set; }

    /// <summary>The ids of the user's vaults still to be re-keyed (stage 2) after their user key was rotated
    /// (<see cref="UserKeyRotation"/>), which records every vault of the user here.</summary>
    [BsonElement("rekeyPending"), BsonIgnoreIfNull]
    public List<string>? RekeyPending { get; set; }

    /// <summary>How many re-keying starts and finishes touched the user's vaults; incremented in each of their
    /// transactions, a real write to this document, so that a vault, key or connection created at the same time
    /// conflicts with them (rekeying design §3).</summary>
    [BsonElement("vaultsRekeyed")]
    public long VaultsRekeyed { get; set; }

    /// <summary>"Ask for my password when downloading several files": stored only when turned off, so a user
    /// without the field (every user before it existed) is asked.</summary>
    [BsonElement("askPasswordForDownloads"), BsonDefaultValue(true), BsonIgnoreIfDefault]
    public bool AskPasswordForDownloads { get; set; } = true;

    /// <summary>When the user's vault Skills was found or made (<see cref="Skills.SkillsVaults"/>); null until then, so a
    /// user from before it gets it at her next sign-in.</summary>
    [BsonElement("skillsAt"), BsonIgnoreIfNull]
    public DateTime? SkillsAt { get; set; }

    /// <summary>Which vault or alias made room for the vault Skills (<see cref="Skills.SkillsVaults.NoticeAsync"/>), sealed
    /// under a key derived from the user key; null when there was none or she dismissed it.</summary>
    [BsonElement("skillsNotice"), BsonIgnoreIfNull]
    public byte[]? SkillsNotice { get; set; }

    /// <summary>The ids of the vaults she marked discreet, sealed under a key derived from the user key
    /// (<see cref="Accounts.DiscreetVaults"/>); null until she marks one. Keeps ids of vaults that are gone.</summary>
    [BsonElement("discreetVaults"), BsonIgnoreIfNull]
    public byte[]? DiscreetVaults { get; set; }

    /// <summary>The ids of the vaults she marked Not for AI for herself (<see cref="Accounts.NotForAiVaults"/>, ADR 0144),
    /// sealed under a key derived from the user key; null until she marks one. Keeps ids of vaults that are gone.</summary>
    [BsonElement("notForAiVaults"), BsonIgnoreIfNull]
    public byte[]? NotForAiVaults { get; set; }

    /// <summary>What checks the PIN that shows her discreet vaults; null until she sets one.</summary>
    [BsonElement("discreetPin"), BsonIgnoreIfNull]
    public PinVerifierDocument? DiscreetPin { get; set; }

    /// <summary>Her calendar's time zone, an IANA id (calendar spec §3); null until she chooses one. Plain: it names no vault.</summary>
    [BsonElement("calendarZone"), BsonIgnoreIfNull]
    public string? CalendarZone { get; set; }

    /// <summary>Her week (fixes spec §2.4): seven levels, Monday to Sunday, each <c>workday</c>, <c>lighter</c> or <c>off</c>;
    /// null until she chooses (the web app then shades her browser's weekend). Plain, as the zone: it names no vault.</summary>
    [BsonElement("calendarDays"), BsonIgnoreIfNull]
    public string[]? CalendarDays { get; set; }

    /// <summary>Her last view per calendar (calendar spec §7.3), sealed under a key derived from the user key since it
    /// names vaults (CalendarSettings); null until she keeps one.</summary>
    [BsonElement("calendarViews"), BsonIgnoreIfNull]
    public byte[]? CalendarViews { get; set; }

    /// <summary>Her own TensorX key (BYOK), sealed under a key derived from the user key (<see cref="Accounts.EmbeddingsKeys"/>);
    /// null until she saves one.</summary>
    [BsonElement("embeddingsKey"), BsonIgnoreIfNull]
    public byte[]? EmbeddingsKey { get; set; }

    /// <summary>The id of that key, random and new with every key saved, in the clear: a vault's copy of the key carries
    /// it, and is used only while it is this one (<see cref="Vaults.VaultCatalog"/>), so that the server can tell a copy
    /// she replaced or removed without her user key. Null while she has no key.</summary>
    [BsonElement("embeddingsKeyId"), BsonIgnoreIfNull]
    public string? EmbeddingsKeyId { get; set; }

    /// <summary>Their own ElevenLabs key (voice spec, decision 3), sealed under a key derived from the user key
    /// (<see cref="Voice.VoiceKeys"/>); null until they save one.</summary>
    [BsonElement("voiceKey"), BsonIgnoreIfNull]
    public byte[]? VoiceKey { get; set; }

    /// <summary>Their AI actions state, provider keys among it (AI actions spec §11.3), sealed under a key derived from the
    /// user key (<see cref="Ai.AiStore"/>); null until they save something.</summary>
    [BsonElement("aiState"), BsonIgnoreIfNull]
    public byte[]? AiState { get; set; }

    /// <summary>Their second factor (<see cref="Accounts.TwoFactor"/>, ADR 0135); null while it is off.</summary>
    [BsonElement("twoFactor"), BsonIgnoreIfNull]
    public TwoFactorDocument? TwoFactor { get; set; }

    /// <summary>When an admin last removed their second factor, until they are told at their next sign-in.</summary>
    [BsonElement("twoFactorRemovedAt"), BsonIgnoreIfNull]
    public DateTime? TwoFactorRemovedAt { get; set; }

    /// <summary>Their own monthly allowance of reading aloud, in ElevenLabs characters (<see cref="Voice.VoiceUsage"/>): null
    /// for the server's default, <see cref="Voice.VoiceUsage.Unlimited"/>, or a number.</summary>
    [BsonElement("voiceCharacters"), BsonIgnoreIfNull]
    public long? VoiceCharacters { get; set; }

    /// <summary>Their own monthly allowance of dictation, in minutes, as <see cref="VoiceCharacters"/>.</summary>
    [BsonElement("voiceMinutes"), BsonIgnoreIfNull]
    public long? VoiceMinutes { get; set; }

    /// <summary>Her favourite commands, each <c>&lt;id&gt;@&lt;ticks added&gt;</c> (<see cref="Accounts.Favourites"/>); null
    /// until she keeps one. Plain, as the zone: a command names no vault.</summary>
    [BsonElement("favourites"), BsonIgnoreIfNull]
    public string[]? Favourites { get; set; }

    /// <summary>Her favourites bound to a vault (a vault, its board, calendar or gallery, a note), sealed under a key derived
    /// from the user key since they name vaults (<see cref="Accounts.Favourites"/>); null until she keeps one.</summary>
    [BsonElement("favouritesSealed"), BsonIgnoreIfNull]
    public byte[]? FavouritesSealed { get; set; }

    /// <summary>Her icon for each of her vaults, an emoji by the vault's id, sealed under a key derived from the user key
    /// since it names vaults (<see cref="Accounts.VaultIcons"/>); null until she gives one an icon.</summary>
    [BsonElement("vaultIconsSealed"), BsonIgnoreIfNull]
    public byte[]? VaultIconsSealed { get; set; }

    /// <summary>Her settings that follow her from device to device, one record sealed under a key derived from the user key
    /// since it names vaults (<see cref="Accounts.AccountSettings"/>); null until she chooses one.</summary>
    [BsonElement("accountSettings"), BsonIgnoreIfNull]
    public byte[]? AccountSettingsSealed { get; set; }

    /// <summary>Her fetch key (fetch keys at rest design §3), sealed under a key derived from the user key
    /// (<see cref="Curl.FetchKeys"/>), and sealed again when the user key changes (<see cref="UserKeyRotation"/>); null
    /// until her sites are first sealed under it. Her apps that may fetch hold it in slots of their own.</summary>
    [BsonElement("fetchKey"), BsonIgnoreIfNull]
    public byte[]? FetchKey { get; set; }

    /// <summary>Her Zotero key (Zotero items design §5.1): 32 random bytes of its own, never her fetch key, sealed under a key
    /// derived from the user key (<see cref="Zotero.ZoteroKeys"/>) and sealed again when the user key changes
    /// (<see cref="UserKeyRotation"/>); her apps hold it in slots of their own. Null while she has no Zotero connection.</summary>
    [BsonElement("zoteroKey"), BsonIgnoreIfNull]
    public byte[]? ZoteroKey { get; set; }

    /// <summary>Her Zotero API key and what it reaches as Zotero answered when she connected it, sealed under her Zotero key.</summary>
    [BsonElement("zotero"), BsonIgnoreIfNull]
    public byte[]? Zotero { get; set; }

    /// <summary>The keys of their drives' kept versions and record of writes, a list sealed under a key derived from the user key
    /// (<see cref="Drives.DriveKeys"/>), and sealed again, with a new key added, when the user key changes
    /// (<see cref="UserKeyRotation"/>); null before the first write to a drive.</summary>
    [BsonElement("driveKeys"), BsonIgnoreIfNull]
    public byte[]? DriveKeys { get; set; }

    /// <summary>How many days what a write to a drive replaced or deleted is kept
    /// (<see cref="Drives.KeptVersions.SetDaysAsync"/>); null for the least.</summary>
    [BsonElement("keptDays"), BsonIgnoreIfNull]
    public int? KeptDays { get; set; }

    /// <summary>Random bytes, set anew in the transaction that writes a kept version, a record's entry or <see cref="KeptDays"/>: a real
    /// write to this document, so that these conflict with each other, with a change of the user key and with the account's
    /// deletion. They say nothing.</summary>
    [BsonElement("driveTurn"), BsonIgnoreIfNull]
    public byte[]? DriveTurn { get; set; }

    /// <summary>Her fetch sites, hosts and headers, sealed under her fetch key (<see cref="Curl.FetchSites"/>); null until
    /// she adds one, or while her sites are still the preview's (<see cref="PreviewFetchSites"/>).</summary>
    [BsonElement("fetchSitesSealed"), BsonIgnoreIfNull]
    public byte[]? FetchSitesSealed { get; set; }

    /// <summary>Her fetch sites as the 0.8.0 preview kept them, sealed under her key from the server's curl key; moved under
    /// her fetch key at her next visit (<see cref="Curl.FetchKeys.SettleAsync"/>), and used by her apps until then.</summary>
    [BsonElement("fetchSites"), BsonIgnoreIfNull]
    public byte[]? PreviewFetchSites { get; set; }

    /// <summary>"Let my agents fetch from any public site (without a key)": stored only when on, and counting only where the
    /// server offers it (<c>KUMBU_CURL_ANY_HOST</c>). Plain: it names nothing.</summary>
    [BsonElement("fetchAnyHost"), BsonIgnoreIfDefault]
    public bool FetchAnyHost { get; set; }

    /// <summary>The named sources another user wrote that she confirmed, one version each, newest last, as keyed hashes
    /// (<see cref="Curl.SourceConfirmations"/>): they name nothing without the curl key; null until she confirms one.</summary>
    [BsonElement("fetchConfirmed"), BsonIgnoreIfNull]
    public string[]? FetchConfirmed { get; set; }

    /// <summary>The capabilities the admin picked her for, where a connection serves only people picked (the providers admin
    /// design §2.3, §10); null for none.</summary>
    [BsonElement("providerPicks"), BsonIgnoreIfNull]
    public List<string>? ProviderPicks { get; set; }

    /// <summary>Her own monthly budget per capability on the server's keys, −1 for no limit; a capability left out uses the
    /// default (the providers admin design §6); null for none.</summary>
    [BsonElement("budgets"), BsonIgnoreIfNull]
    public Dictionary<string, long>? Budgets { get; set; }

    public User ToUser() => new(Id, Username, Display, Role, Active, CreatedAt, LastSignInAt, PreviousSignInAt, TwoFactor is not null, ProviderPicks, Budgets);
}

/// <summary>A PIN's Argon2id derivation with its own salt: it only checks the PIN, never a key.</summary>
[BsonIgnoreExtraElements]
public sealed class PinVerifierDocument
{
    [BsonElement("salt")]
    public byte[] Salt { get; set; } = [];

    [BsonElement("verifier")]
    public byte[] Verifier { get; set; } = [];
}

/// <summary>A slot of the user key (collection <c>user_slots</c>): the user key, wrapped with a key derived from one credential.</summary>
[BsonIgnoreExtraElements]
public sealed class UserSlotDocument
{
    public const string Password = "password";
    public const string Recovery = "recovery";
    public const string Session = "session";

    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("user")]
    public string User { get; set; } = "";

    [BsonElement("kind")]
    public string Kind { get; set; } = "";

    /// <summary>The Argon2id salt, for a password slot.</summary>
    [BsonElement("salt"), BsonIgnoreIfNull]
    public byte[]? Salt { get; set; }

    /// <summary>Identifies which credential the slot belongs to (sessions); derived, never the credential itself.</summary>
    [BsonElement("lookup"), BsonIgnoreIfNull]
    public byte[]? Lookup { get; set; }

    [BsonElement("wrapped")]
    public byte[] Wrapped { get; set; } = [];

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }

    /// <summary>
    /// Sessions only. A TTL index (<see cref="Sessions"/>) makes MongoDB delete every slot that has this field
    /// once the time has passed, so a slot of another kind must never set it.
    /// </summary>
    [BsonElement("expiresAt"), BsonIgnoreIfNull]
    public DateTime? ExpiresAt { get; set; }

    [BsonElement("lastUsedAt"), BsonIgnoreIfNull]
    public DateTime? LastUsedAt { get; set; }

    /// <summary>Sessions only: "keep me signed in", so the session's outer limits are the remembered ones.</summary>
    [BsonElement("remembered"), BsonIgnoreIfDefault]
    public bool Remembered { get; set; }

    /// <summary>Sessions only: what the session list calls it ("Firefox on Linux", <see cref="Sessions.DeviceOf"/>),
    /// worked out from the sign-in's User-Agent, which isn't kept; null without one, and for sessions from before.</summary>
    [BsonElement("device"), BsonIgnoreIfNull]
    public string? Device { get; set; }

    /// <summary>A remembered session's normal window: when the password was last given (sign-in or confirmation).</summary>
    [BsonElement("confirmedAt"), BsonIgnoreIfNull]
    public DateTime? ConfirmedAt { get; set; }

    /// <summary>A remembered session's normal window: when it was last used while open.</summary>
    [BsonElement("windowUsedAt"), BsonIgnoreIfNull]
    public DateTime? WindowUsedAt { get; set; }

    /// <summary>A remembered session: the wrong passwords given through it since the last right one
    /// (<see cref="Sessions.PasswordWrongAsync"/>).</summary>
    [BsonElement("wrongPasswords"), BsonIgnoreIfDefault]
    public int WrongPasswords { get; set; }

    /// <summary>A remembered session: every wrong password given through it, which a right one doesn't reset.</summary>
    [BsonElement("wrongPasswordsTotal"), BsonIgnoreIfDefault]
    public int WrongPasswordsTotal { get; set; }

    /// <summary>Sessions only: when the PIN last showed the discreet vaults (<see cref="Sessions.RevealAsync"/>); null
    /// while they are hidden.</summary>
    [BsonElement("revealedAt"), BsonIgnoreIfNull]
    public DateTime? RevealedAt { get; set; }

    /// <summary>Sessions only: when that reveal ends; null with <see cref="RevealedAt"/> set means until the session ends
    /// or they are hidden again.</summary>
    [BsonElement("revealUntil"), BsonIgnoreIfNull]
    public DateTime? RevealUntil { get; set; }

    /// <summary>Sessions only: every PIN entered through it, right or wrong (<see cref="Sessions.PinEnteredAsync"/>).</summary>
    [BsonElement("pinEntries"), BsonIgnoreIfDefault]
    public int PinEntries { get; set; }

    /// <summary>Sessions only: the discreet note open while revealed, sealed, which one late save may still reach.</summary>
    [BsonElement("lateSave"), BsonIgnoreIfNull]
    public byte[]? LateSave { get; set; }

    /// <summary>Sessions only: <see cref="LateSave"/> was put back once after a failed late save; it isn't again.</summary>
    [BsonElement("lateSaveRetried"), BsonIgnoreIfDefault]
    public bool LateSaveRetried { get; set; }
}
