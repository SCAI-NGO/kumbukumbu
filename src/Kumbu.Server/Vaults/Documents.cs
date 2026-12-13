// SPDX-License-Identifier: AGPL-3.0-or-later
using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace Kumbu.Server.Vaults;

/// <summary>A vault: a random id and its sealed name. Everything else about it lives in its documents.</summary>
public sealed class VaultDocument
{
    [BsonId]
    public string Id { get; set; } = "";

    [BsonElement("meta")]
    public byte[] Meta { get; set; } = [];

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }

    /// <summary>Set while the vault is re-keyed (its two-key period, rekeying design §3): from the start transaction
    /// to the finish. Meanwhile the vault loads only as a placeholder and nothing writes to it.</summary>
    [BsonElement("rekeyStartedAt"), BsonIgnoreIfNull]
    public DateTime? RekeyStartedAt { get; set; }

    /// <summary>The ids of the members' API keys, connections and WebDAV shares (<c>dav:{id}</c>) whose slots on the
    /// vault the start of its run took (collab design §7.1); the finish moves them into its event, so that each is told once (§8.4), also after a resume.</summary>
    [BsonElement("rekeyEnded"), BsonIgnoreIfNull]
    public List<string>? RekeyEnded { get; set; }

    /// <summary>The ids of the memberships those keys and connections were of; the finish leaves each that is still
    /// active a notice (<see cref="Sharing.MemberNotices"/>), also after a resume.</summary>
    [BsonElement("rekeyEndedMembers"), BsonIgnoreIfNull]
    public List<string>? RekeyEndedMembers { get; set; }

    /// <summary>Written by every transaction that creates or activates a membership, so that two at once conflict and
    /// the member limits hold (collab design §13 M8).</summary>
    [BsonElement("membershipsChanged"), BsonIgnoreIfDefault]
    public long MembershipsChanged { get; set; }

    /// <summary>Set when the owner deleted her account and gave the members time (collab design §7.3, a later step):
    /// the vault then takes no new member.</summary>
    [BsonElement("closingAt"), BsonIgnoreIfNull]
    public DateTime? ClosingAt { get; set; }

    /// <summary>What the vault is for, when it is more than a vault (<see cref="VaultKinds"/>); null for an ordinary one.</summary>
    [BsonElement("kind"), BsonIgnoreIfNull]
    public string? Kind { get; set; }
}

/// <summary>The kinds a vault can be marked with (<see cref="VaultDocument.Kind"/>).</summary>
public static class VaultKinds
{
    /// <summary>The vault that holds its owner's skills.</summary>
    public const string Skills = "skills";

    /// <summary>The vault of Wikipedia articles, at most one per person (the mount vaults design, §3.1).</summary>
    public const string Wikipedia = "wikipedia";

    /// <summary>A WebDAV drive: a read-only view of a server's files through its owner's credentials (the WebDAV drives design).</summary>
    public const string WebDav = "webdav";

    /// <summary>True for a kind that mounts an outside source into the vault; not for <see cref="Skills"/>.</summary>
    public static bool IsMount(string? kind) => kind is Wikipedia or WebDav;
}

/// <summary>A key slot: the vault key, wrapped with a key derived from one credential.</summary>
public sealed class SlotDocument
{
    public const string ApiKey = "key";
    public const string Recovery = "recovery";

    /// <summary>The vault key wrapped by the owner's user key (accounts design §3); has no recovery slot of its own.</summary>
    public const string User = "user";

    /// <summary>
    /// The new vault key of a re-keying run (rekeying design §3), wrapped as the owner's <see cref="User"/> slot is,
    /// under the same lookup but without a name hash: at most one per vault (unique partial index), from the start
    /// of the run to its finish, which wraps it into the user slot and deletes this one.
    /// </summary>
    public const string UserNext = "user-next";

    /// <summary>A slot of one OAuth token (code, access or refresh) of a connection; vanishes with the token.</summary>
    public const string Connection = "connection";

    /// <summary>
    /// A member's way into a shared vault (collab design §2.2), under the member's own <see cref="Lookup"/> and with the
    /// alias's hash in <see cref="NameId"/>. Never ownership: it carries no <see cref="Owner"/>, and only a <see cref="User"/>
    /// slot makes its user the vault's owner. Opens only while its <see cref="Membership"/> is active.
    /// </summary>
    public const string Member = "member";

    /// <summary>A pending invitation's slot, wrapped under a key from the invite secret; expires with it.</summary>
    public const string Invite = "invite";

    /// <summary>A WebDAV share's slot (WebDAV design §4): sealed as an <see cref="ApiKey"/> slot is, under a key of its own
    /// and with the share's id in <see cref="ShareId"/>, never in <see cref="KeyId"/>, so nothing that looks for API keys
    /// finds it. Never "May publish".</summary>
    public const string Dav = "dav";

    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("kind")]
    public string Kind { get; set; } = "";

    /// <summary>Identifies which credential the slot belongs to; derived, never the credential itself.</summary>
    [BsonElement("lookup"), BsonIgnoreIfNull]
    public byte[]? Lookup { get; set; }

    /// <summary>User and member slots only: a keyed hash of the vault's normalised name (for a member slot, the alias),
    /// so MongoDB can keep a user's vault names unique (partial unique index with <see cref="Lookup"/>) without ever
    /// seeing a name.</summary>
    [BsonElement("nameId"), BsonIgnoreIfNull]
    public byte[]? NameId { get; set; }

    /// <summary>User slots only: the owner's user id, in the clear, so the admin's user list can count a user's
    /// vaults and their storage without any key. Which user owns which vaults is no secret from the operator.</summary>
    [BsonElement("owner"), BsonIgnoreIfNull]
    public string? Owner { get; set; }

    /// <summary>
    /// Slots of an API key (kind <see cref="ApiKey"/>) only: the key's id. Such a slot seals the vault key together
    /// with the key's right on the vault; the dev token's slots have none and seal the vault key alone.
    /// </summary>
    [BsonElement("apiKey"), BsonIgnoreIfNull]
    public string? KeyId { get; set; }

    /// <summary>Slots of a WebDAV share (kind <see cref="Dav"/>) only: the share's id. Sealed with the right, as an API
    /// key's slot.</summary>
    [BsonElement("share"), BsonIgnoreIfNull]
    public string? ShareId { get; set; }

    /// <summary>Slots of a connection's token (kind <see cref="Connection"/>) only: the connection, so its revocation
    /// finds every slot of it; such a slot seals the vault key with the right, as an API key's does.</summary>
    [BsonElement("connection"), BsonIgnoreIfNull]
    public string? ConnectionId { get; set; }

    /// <summary>Slots of a connection's token only: the token's id (<c>oauth_tokens._id</c>), never the token.</summary>
    [BsonElement("token"), BsonIgnoreIfNull]
    public string? TokenId { get; set; }

    /// <summary>When the token expires, if it does: a TTL index deletes the slot then. Expiry is also checked in code,
    /// since the TTL monitor runs only about once a minute.</summary>
    [BsonElement("expiresAt"), BsonIgnoreIfNull]
    public DateTime? ExpiresAt { get; set; }

    /// <summary>Slots of kind <see cref="Member"/> and <see cref="Invite"/>: the membership they belong to.</summary>
    [BsonElement("membership"), BsonIgnoreIfNull]
    public string? Membership { get; set; }

    /// <summary>A member's API key and connection slots: the membership they were derived through. Slots without it
    /// are the owner's.</summary>
    [BsonElement("grantedVia"), BsonIgnoreIfNull]
    public string? GrantedVia { get; set; }

    /// <summary>Member slots: the member's name for the vault, sealed under <see cref="AliasKey"/>.</summary>
    [BsonElement("alias"), BsonIgnoreIfNull]
    public byte[]? Alias { get; set; }

    /// <summary>Member slots: the random key the alias is sealed under, itself sealed under a key from the member's
    /// user key. Her keys and connections on the vault seal a copy of it, so they read the alias she has now.</summary>
    [BsonElement("aliasKey"), BsonIgnoreIfNull]
    public byte[]? AliasKey { get; set; }

    /// <summary>Slots with <see cref="GrantedVia"/>: when they last opened the vault, to the minute.</summary>
    [BsonElement("usedAt"), BsonIgnoreIfNull]
    public DateTime? UsedAt { get; set; }

    [BsonElement("wrapped")]
    public byte[] Wrapped { get; set; } = [];

    [BsonElement("createdAt")]
    public DateTime CreatedAt { get; set; }
}

/// <summary>
/// A note (collection <c>notes</c>), a trashed note (<c>trash</c>), a move record (<c>moves</c>), an attachment's record
/// (<c>attachments</c>) or a trashed one (<c>attachment_trash</c>), among others.
/// Only what MongoDB itself needs is in the clear: the vault id, a keyed hash of the path (for the unique
/// index and lookups), the revision (for compare-and-swap) and the times the TTL indexes expire on.
/// </summary>
[BsonIgnoreExtraElements]
public sealed class SealedDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("pid")]
    public byte[] PathId { get; set; } = [];

    [BsonElement("rev")]
    public long Revision { get; set; }

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];

    [BsonElement("deletedAt"), BsonIgnoreIfNull]
    public DateTime? DeletedAt { get; set; }

    [BsonElement("at"), BsonIgnoreIfNull]
    public DateTime? At { get; set; }
}

/// <summary>
/// The bytes of an attachment version (collection <c>blobs</c>), sealed, once per vault and content. In the clear: the
/// vault id, a keyed hash of the bytes (<see cref="UnlockedVault.BlobId"/>, never a plain hash: that would let anyone
/// with the database confirm that a vault holds a known file) and when the bytes were last put, so that a sweep leaves
/// an upload whose record isn't committed yet alone (<see cref="BlobSweep"/>).
/// </summary>
[BsonIgnoreExtraElements]
public sealed class BlobDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("bid")]
    public byte[] BlobId { get; set; } = [];

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];

    [BsonElement("at")]
    public DateTime At { get; set; }

    /// <summary>
    /// Set on the head of a file larger than 15 MB (files spec, decisions 9–10): <see cref="Blob"/> then seals the file's
    /// data key, size and hash (<see cref="UnlockedVault.SealLargeBlobHead"/>), and this many chunks in
    /// <c>blob_chunks</c> hold the bytes. In the clear for the sweep, which releases a head with its chunks; a reader
    /// checks it against the count inside the seal. Absent on a blob that is the bytes themselves.
    /// </summary>
    [BsonElement("chunks"), BsonIgnoreIfNull]
    public int? Chunks { get; set; }
}

/// <summary>
/// A chunk of a file larger than 15 MB (collection <c>blob_chunks</c>): 4 MiB of its bytes (the last one less), sealed
/// under the file's own data key and bound to the vault, the head's document id, its number and whether it is the last
/// (<see cref="UnlockedVault.SealChunk"/>). In the clear: the vault id, the head's document id, the number and when it
/// was written, so that the sweep can tell the chunks of an upload that stopped half way (no head) once they are old.
/// </summary>
[BsonIgnoreExtraElements]
public sealed class BlobChunkDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("head")]
    public ObjectId Head { get; set; }

    [BsonElement("n")]
    public int N { get; set; }

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];

    [BsonElement("at")]
    public DateTime At { get; set; }
}

/// <summary>
/// A part of a PDF's analysis (collection <c>pdf_analyses</c>), which belongs to the PDF's blob as the bytes do:
/// part 0 the measurements (or why there are none), parts 1… the page text. Sealed under the vault key, bound to the
/// blob's id and the part number (<see cref="UnlockedVault.SealPdfAnalysis{T}"/>); in the clear only the vault, the
/// blob's id (as in <see cref="BlobDocument"/>), the part and when it was stored.
/// </summary>
[BsonIgnoreExtraElements]
public sealed class PdfAnalysisDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("bid")]
    public byte[] BlobId { get; set; } = [];

    [BsonElement("part")]
    public int Part { get; set; }

    [BsonElement("blob")]
    public byte[] Blob { get; set; } = [];

    [BsonElement("at")]
    public DateTime At { get; set; }
}

/// <summary>A PDF's blob waiting for its analysis (collection <c>pdf_jobs</c>): no content, one per vault and blob.</summary>
[BsonIgnoreExtraElements]
public sealed class PdfJobDocument
{
    [BsonId]
    public ObjectId Id { get; set; }

    [BsonElement("vault")]
    public string Vault { get; set; } = "";

    [BsonElement("bid")]
    public byte[] BlobId { get; set; } = [];

    [BsonElement("at")]
    public DateTime At { get; set; }

    /// <summary>Analyses tried and failed so far.</summary>
    [BsonElement("tries")]
    public int Tries { get; set; }
}
