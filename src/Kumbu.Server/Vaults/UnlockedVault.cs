// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using Kumbu.Core.Attachments;
using Kumbu.Core.Calendar;
using Kumbu.Core.Crypto;
using Kumbu.Core.Graph;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Publishing;
using MongoDB.Bson;

namespace Kumbu.Server.Vaults;

/// <summary>
/// An unlocked vault: its keys and its decrypted working set (concept §7). Reads use immutable snapshots;
/// writes take <see cref="Gate"/>, change MongoDB first and the snapshot after. The gates are the vault's, not the
/// object's (<see cref="VaultCatalog.LocksFor"/>): every object of one vault id, an older one a request still holds
/// included, waits on the same pair, so a re-keying run that holds them excludes them all.
/// </summary>
public sealed class UnlockedVault
{
    private readonly byte[] _contentKey;
    private readonly byte[] _pathKey;
    private readonly byte[] _textKey;
    private readonly byte[] _blobKey;
    private readonly byte[] _largeBlobKey;
    private readonly IReadOnlyDictionary<string, byte[]> _membershipKeys;
    private readonly byte[] _fetchLogKey;
    private readonly byte[] _activityKey;
    private readonly byte[] _proposalKey;
    private readonly byte[] _driveSettingsKey;
    private readonly byte[] _driveListingKey;
    private readonly byte[] _driveLinksKey;
    private long _lastUsed;

    /// <summary>Taken by a graph's build; internal for the tests.</summary>
    internal SemaphoreSlim GraphGate { get; } = new(1, 1);

    /// <summary>Drawn when the vault is loaded, so a graph version never repeats across restarts or evictions (graph
    /// backend spec §4.4).</summary>
    private readonly string _graphEpoch = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(8));
    private long _graphCounter;
    private (LinkGraph Graph, object Notes, object Attachments)? _graph;
    private readonly Lock _rebasedLock = new();
    /// <summary>The graph under other names than the stored one, the most recently read last.</summary>
    private (LinkGraph? Source, List<(string Name, LinkGraph Graph)> ByName) _rebased = (null, []);

    /// <summary>The most names the graph is kept under besides the stored one: a display name and a few members' aliases
    /// read at once. A name read beyond them drops the one read longest ago.</summary>
    internal const int RebasedNames = 4;

    public UnlockedVault(string id, string name, ReadOnlySpan<byte> vaultKey, DateTime now, VaultLocks locks)
    {
        Id = id;
        Name = name;
        Gate = locks.Gate;
        IndexGate = locks.IndexGate;
        _contentKey = VaultCrypto.Derive(vaultKey, "kumbu/v1/content", []);
        KeyId = VaultCrypto.Derive(vaultKey, "kumbu/v1/key-id", []);
        _pathKey = VaultCrypto.Derive(vaultKey, "kumbu/v1/path-id", []);
        _textKey = VaultCrypto.Derive(vaultKey, "kumbu/v1/text-id", []);
        _blobKey = VaultCrypto.Derive(vaultKey, "kumbu/v1/blob-id", []);
        _largeBlobKey = VaultCrypto.Derive(vaultKey, "kumbu/v1/large-blob-id", []);
        var salt = System.Text.Encoding.UTF8.GetBytes(id);
        var membershipKeys = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        foreach (var purpose in new[] { Sharing.Memberships.LabelPurpose, Sharing.Memberships.WritersPurpose, Sharing.Memberships.WriterIdsPurpose })
        {
            membershipKeys[purpose] = VaultCrypto.Derive(vaultKey, purpose, salt);
        }

        _membershipKeys = membershipKeys;
        _fetchLogKey = VaultCrypto.Derive(vaultKey, Curl.FetchLog.Purpose, salt);
        _activityKey = VaultCrypto.Derive(vaultKey, WriteActivity.Purpose, salt);
        _proposalKey = VaultCrypto.Derive(vaultKey, Proposals.Proposals.Purpose, salt);
        _driveSettingsKey = VaultCrypto.Derive(vaultKey, Drives.DriveStore.SettingsPurpose, salt);
        _driveListingKey = VaultCrypto.Derive(vaultKey, Drives.DriveStore.ListingPurpose, salt);
        _driveLinksKey = VaultCrypto.Derive(vaultKey, Drives.DriveStore.LinksPurpose, salt);
        Horizon = now;
        Touch(now);
    }

    /// <summary>
    /// Since when <see cref="ChangedAt"/> knows every change: this object's creation. A sync client's cursor from
    /// before it (a restart, the vault locked and unlocked, re-keyed) gets the full list instead (sync spec §5).
    /// </summary>
    public DateTime Horizon { get; }

    /// <summary>The properties whose values are embedded and searched by meaning (ADR 0054), in the owner's order. Set
    /// under <see cref="Gate"/>, after the meta is written.</summary>
    public IReadOnlyList<string> Semantic { get; set; } = Kumbu.Core.Search.PropertyTexts.Defaults;

    /// <summary>What the vault is marked as (<see cref="VaultKinds"/>), null for an ordinary vault.</summary>
    public string? Kind { get; init; }

    /// <summary>A drive's listing, link targets and status (<see cref="Drives.DriveStore"/>), loaded with the vault; null
    /// for every kind but <see cref="VaultKinds.WebDav"/>. Set under <see cref="Gate"/>, after the write.</summary>
    public Drives.DriveState? Drive { get; set; }

    /// <summary>Its read-only marks (ADR 0147), from its meta; null for none. Set under <see cref="Gate"/>, after the meta is
    /// written.</summary>
    public Protection? Protection { get; set; }

    /// <summary>Its owner marked it Not for AI (ADR 0144), for everyone who reaches it. Set under <see cref="Gate"/>, after
    /// the meta is written.</summary>
    public bool NotForAi { get; set; }

    /// <summary>Its owner marked it adult (ADR 0186), for everyone who reaches it: AI actions keep restricted makers out and
    /// add the adult preamble. Set under <see cref="Gate"/>, after the meta is written.</summary>
    public bool Adult { get; set; }

    /// <summary>Which providers and makers its owner lets AI actions use here (ADR 0214), for everyone; null is no limit. Set
    /// as <see cref="Adult"/> is.</summary>
    public Ai.AiPolicy? AiPolicy { get; set; }

    /// <summary>
    /// When each path last changed by a commit through this object (or, for a request still holding an older one, by
    /// that commit: <see cref="EncryptedNoteStore"/> records it here too). Set under <see cref="Gate"/>, after the
    /// commit, so a time is never earlier than the change it stands for became visible.
    /// </summary>
    public ImmutableDictionary<VaultPath, DateTime> ChangedAt { get; set; } = ImmutableDictionary<VaultPath, DateTime>.Empty;

    public string Id { get; }

    /// <summary>Derived from the vault key; a slot that unwraps to another key doesn't get this vault.</summary>
    public byte[] KeyId { get; }

    public string Name { get; }

    /// <summary>The id of the account that owns the vault; null for a vault without one, the dev token's.</summary>
    public string? Owner { get; init; }

    /// <summary>The name its owner renamed the vault to (rename spec §1.2), or null; <see cref="Name"/>, in every stored
    /// path, never changes. Set under <see cref="Gate"/>; after a rename, on the object current then, under the catalog's
    /// loading lock instead, under which a load publishes its object.</summary>
    public string? DisplayName { get; set; }

    /// <summary>The name the owner and her credentials see the vault under.</summary>
    public string Shown => DisplayName ?? Name;

    /// <summary>Writes of the vault, one at a time.</summary>
    public SemaphoreSlim Gate { get; }

    /// <summary>
    /// A placeholder of a vault in its two-key period (rekeying design §3): named, with its embedding provider, but
    /// no working set. The name lists keep it; every other path refuses it (<see cref="VaultCatalog.CheckWritable"/>).
    /// </summary>
    public bool Pending { get; init; }

    /// <summary>Whether every folder of the working set holds its marker since this object was opened (ADR 0072): set
    /// once a store gave the folders from before the markers theirs, so that it is looked for once per unlock.</summary>
    internal bool FoldersKept { get; set; }

    public ImmutableDictionary<VaultPath, (ObjectId Id, StoredNote Note)> Notes { get; set; } =
        ImmutableDictionary<VaultPath, (ObjectId, StoredNote)>.Empty;

    public ImmutableList<(ObjectId Id, TrashedNote Trashed)> Trash { get; set; } = [];

    public ImmutableList<MoveRecord> Moves { get; set; } = [];

    /// <summary>The attachments' records, small; their bytes stay in MongoDB until a request reads them.</summary>
    public ImmutableDictionary<VaultPath, (ObjectId Id, StoredAttachment Attachment)> Attachments { get; set; } =
        ImmutableDictionary<VaultPath, (ObjectId, StoredAttachment)>.Empty;

    public ImmutableList<(ObjectId Id, TrashedAttachment Trashed)> AttachmentTrash { get; set; } = [];

    /// <summary>Each note's links, tags and dates as last parsed or read from the stored extracts, with the content they
    /// were made from: a note made again at its path starts at revision 1 again, so the revision alone can't tell. Set
    /// by the load before the vault is published, then by a build under the graph's gate or by <see cref="ExtractOf"/>.</summary>
    internal ImmutableDictionary<VaultPath, (string Content, LinkExtract Extract)> Extracts
    {
        get => Volatile.Read(ref _extracts);
        set => Volatile.Write(ref _extracts, value);
    }

    private ImmutableDictionary<VaultPath, (string Content, LinkExtract Extract)> _extracts =
        ImmutableDictionary<VaultPath, (string, LinkExtract)>.Empty;

    /// <summary>How many notes have been parsed for the graph, for the tests.</summary>
    internal int Parses => Volatile.Read(ref _parses);

    private int _parses;

    /// <summary>
    /// The resolved links of the vault under its stored name, for the state of <see cref="Notes"/> and
    /// <see cref="Attachments"/> as they are now (graph backend spec §4.4): kept while both are the objects it was built
    /// from (every change replaces them), else built again, parsing only the notes whose content changed. Its version
    /// rises only when the graph differs from the one before.
    /// </summary>
    public async Task<LinkGraph> GraphAsync(CancellationToken ct)
    {
        // Readers call this outside the gate and at once: one builds, the others wait for its graph, each with its own
        // token. A build given up keeps no graph; the next reader builds again.
        await GraphGate.WaitAsync(ct);
        try
        {
            var (notes, attachments) = (Notes, Attachments);
            if (_graph is { } cached && ReferenceEquals(cached.Notes, notes) && ReferenceEquals(cached.Attachments, attachments)) return cached.Graph;

            var extracts = ImmutableDictionary.CreateBuilder<VaultPath, (string Content, LinkExtract Extract)>();
            var n = 0;
            foreach (var (path, (_, note)) in notes)
            {
                if (++n % 256 == 0) ct.ThrowIfCancellationRequested();
                extracts[path] = Extract(path, note.Content);
            }

            // Built from what this build holds: a writer's ExtractOf may replace the field meanwhile.
            var held = extracts.ToImmutable();
            Extracts = held;
            // Without the folders' markers (ADR 0072): no link leads to one.
            var graph = LinkGraph.Build(Name, held.ToImmutableDictionary(e => e.Key, e => e.Value.Extract), [.. attachments.Keys.Where(p => !Kumbu.Core.Attachments.FolderMarker.Is(p))], ct);
            if (_graph is not { } previous || !graph.SameAs(previous.Graph)) _graphCounter++;
            graph = graph.WithVersion($"{_graphEpoch}.{_graphCounter}");
            _graph = (graph, notes, attachments);
            return graph;
        }
        finally
        {
            GraphGate.Release();
        }
    }

    /// <summary>
    /// <see cref="GraphAsync(CancellationToken)"/> under <paramref name="name"/>, the name the caller has for the vault (it is renamed for her):
    /// rebased once per graph and name, not on every read, as every command that reads links asks for the graph.
    /// </summary>
    public async Task<LinkGraph> GraphAsync(string name, CancellationToken ct)
    {
        var graph = await GraphAsync(ct);
        if (string.Equals(name, Name, StringComparison.Ordinal)) return graph;
        lock (_rebasedLock)
        {
            if (!ReferenceEquals(_rebased.Source, graph)) _rebased = (graph, []);
            var byName = _rebased.ByName;
            var at = byName.FindIndex(r => string.Equals(r.Name, name, StringComparison.Ordinal));
            var rebased = at >= 0 ? byName[at].Graph : graph.Rebased(p => p.WithVault(name));
            if (at >= 0) byName.RemoveAt(at);
            else if (byName.Count == RebasedNames) byName.RemoveAt(0);
            byName.Add((name, rebased));
            return rebased;
        }
    }

    /// <summary>Drops the graph under every other name, once one of them is given up (a rename): the names still in use
    /// are rebased again on their next read.</summary>
    internal void ForgetRebased()
    {
        lock (_rebasedLock) _rebased = (null, []);
    }

    internal int RebasedGraphs
    {
        get
        {
            lock (_rebasedLock) return _rebased.ByName.Count;
        }
    }

    private long RebasedBytes
    {
        get
        {
            lock (_rebasedLock) return _rebased.ByName.Sum(r => Size(r.Graph));
        }
    }

    /// <summary>The extract of a note with <paramref name="content"/>, held for <see cref="GraphAsync(CancellationToken)"/>: the one held if made from
    /// that content, else parsed. A writer calls this under the vault's gate, so it never waits for a reader's build: it
    /// reads the held extracts without the graph's gate, and a build that replaces them meanwhile only costs a parse.</summary>
    internal LinkExtract ExtractOf(VaultPath path, string content)
    {
        if (Known(Extracts, path, content) is { } known) return known;
        var extract = Parse(path, content);
        ImmutableInterlocked.Update(ref _extracts, e => e.SetItem(path, (content, extract)));
        return extract;
    }

    /// <summary>Under <see cref="GraphGate"/>.</summary>
    private (string Content, LinkExtract Extract) Extract(VaultPath path, string content) =>
        Known(Extracts, path, content) is { } known ? (content, known) : (content, Parse(path, content));

    private static LinkExtract? Known(ImmutableDictionary<VaultPath, (string Content, LinkExtract Extract)> held, VaultPath path, string content) =>
        held.TryGetValue(path, out var known) && string.Equals(known.Content, content, StringComparison.Ordinal) ? known.Extract : null;

    private LinkExtract Parse(VaultPath path, string content)
    {
        Interlocked.Increment(ref _parses);
        return LinkExtract.Of(path, content);
    }

    /// <summary>The embeddings of the notes, for semantic search; filled and kept current by the search index.</summary>
    public ImmutableDictionary<VaultPath, NoteEmbeddings> Embeddings { get; set; } = ImmutableDictionary<VaultPath, NoteEmbeddings>.Empty;

    /// <summary>How long the vectors <see cref="Embeddings"/> lost are kept, so that text moved to another note isn't paid
    /// for again: a move queues the old path before the new one, and the new one's writes may settle for
    /// <see cref="Search.SearchIndex.WriteCeiling"/> first. In memory only.</summary>
    internal static readonly TimeSpan DroppedFor = TimeSpan.FromMinutes(10);

    /// <summary>How many of them at most, about 64 MB of the usual length: a note rewritten in a loop drops all of its own each time.</summary>
    internal const int MaxDropped = 16_384;

    private readonly Queue<(DateTimeOffset At, string Model, string Hash, float[] Vector)> _dropped = new();
    private long _droppedBytes;

    /// <summary>The vectors dropped lately, by the model and their text's hash; under <see cref="IndexGate"/>, as the two below.</summary>
    internal IEnumerable<(string Model, string Hash, float[] Vector)> DroppedVectors(DateTimeOffset now)
    {
        ForgetDropped(now);
        return _dropped.Select(d => (d.Model, d.Hash, d.Vector));
    }

    internal void Drop(string model, string hash, float[] vector, DateTimeOffset now)
    {
        _dropped.Enqueue((now, model, hash, vector));
        Interlocked.Add(ref _droppedBytes, 4L * vector.Length);
        ForgetDropped(now);
    }

    /// <summary>Lets go of those older than <see cref="DroppedFor"/>, or too many.</summary>
    internal void ForgetDropped(DateTimeOffset now)
    {
        while (_dropped.TryPeek(out var first) && (_dropped.Count > MaxDropped || now - first.At > DroppedFor))
        {
            _dropped.Dequeue();
            Interlocked.Add(ref _droppedBytes, -4L * first.Vector.Length);
        }
    }

    internal bool HasDropped => Interlocked.Read(ref _droppedBytes) > 0;

    /// <summary>
    /// The embedding provider of this vault: the one its owner chose, or the instance's default
    /// (<see cref="EmbeddingsOptions.Default"/>) if they never chose, an outside one only as <see cref="EmbeddingOffer"/>
    /// says. The choice is sealed in the vault's meta: someone
    /// who can write to the database can't point a vault at a provider and have its notes sent there.
    /// </summary>
    public string EmbeddingProvider { get; set; } = Search.EmbeddingProviders.Internal;

    /// <summary>The name the meta stored where the page reads it as the provider type <see cref="EmbeddingProvider"/>
    /// names (a <c>.env</c> provider <c>my-tx</c> set up as TensorX's preset, <see cref="Search.EmbeddingsCarryOver"/>);
    /// its vectors carry that name in their model key, which the page's driver keeps. Null otherwise.</summary>
    public string? EmbeddingAlias { get; set; }

    /// <summary>The outside provider the instance's default names while the owner never chose (ADR 0228): she is asked
    /// whether the vault's text may go there, and until then it runs on the internal model. Where
    /// <see cref="EmbeddingProvider"/> is that provider already, the vault was embedded with it before she was asked, and she
    /// is only told. Null once she chose, and for a vault nobody owns.</summary>
    public string? EmbeddingOffer { get; set; }

    /// <summary>The page's search-by-meaning settings couldn't be read at the unlock (the database away): the vault is
    /// searched by words, its vectors kept, until the next unlock reads them; never put on the internal model for it.</summary>
    public bool EmbeddingsUnread { get; set; }

    /// <summary>While <see cref="EmbeddingsUnread"/>: the page's count of reads (<see cref="Search.EmbeddingsAccess.Reads"/>)
    /// when it was last tried, so it is tried again only once a read has worked since.</summary>
    internal long EmbeddingsTriedAt { get; set; }

    /// <summary>The owner's own TensorX key while the vault is on <see cref="Search.Byok.Provider"/> (BYOK spec, "How the
    /// key is kept"): a copy sealed in the vault's meta, so the vault can be embedded while its owner isn't signed in.
    /// Null for every other provider. Never logged.</summary>
    public string? EmbeddingKey { get; set; }

    /// <summary>The id of the key whose copy the meta holds, while that is the owner's current key
    /// (<see cref="Accounts.UserDocument.EmbeddingsKeyId"/>), also while BYOK is switched off; null otherwise. What a
    /// replaced or removed key finds its vaults by.</summary>
    public string? EmbeddingKeyId { get; set; }

    /// <summary>Known to be discreet: its owner's session found it on her discreet list, or she just marked it. Such a
    /// vault's text stays on this server, whatever its meta says (<see cref="Search.EmbeddingProviders.Resolve"/>).</summary>
    public bool Discreet { get; set; }

    /// <summary>Its meta stores the internal model, as a discreet vault's does while the page decides
    /// (<see cref="VaultCatalog.KeepDiscreetOnServerAsync"/>).</summary>
    public bool KeptOnServer { get; set; }

    /// <summary>One note is indexed at a time per vault, so two updates of a note can't overtake each other.</summary>
    public SemaphoreSlim IndexGate { get; }

    /// <summary>The named checkpoints; their notes' content stays in MongoDB until a command reads it.</summary>
    public ImmutableList<StoredCheckpoint> Checkpoints { get; set; } = [];

    /// <summary>Path ids of notes and attachment records whose documents don't open. Their paths are sealed, so the
    /// path id is all that's known; it is enough to tell a request that asks for that path.</summary>
    public ImmutableHashSet<string> DamagedPathIds { get; set; } = [];

    /// <summary>Those of <see cref="DamagedPathIds"/> that are attachment records: a client that knows no attachments
    /// isn't told about them.</summary>
    public ImmutableHashSet<string> DamagedAttachmentIds { get; set; } = [];

    /// <summary>How many notes (not attachment records) don't open.</summary>
    public int DamagedNotes => DamagedPathIds.Except(DamagedAttachmentIds).Count;

    public bool IsDamaged(VaultPath path) => DamagedPathIds.Contains(Convert.ToBase64String(PathId(path)));

    public DateTime LastUsed => new(Interlocked.Read(ref _lastUsed), DateTimeKind.Utc);

    /// <summary>Roughly what the working set holds in memory (UTF-16, history and trash included), the link extracts and
    /// the graph built from them included, under every name it is kept under; of attachments only their records, never
    /// their bytes.</summary>
    public long ApproxBytes =>
        Notes.Values.Sum(n => Size(n.Note)) + Trash.Sum(t => Size(t.Trashed.Note)) + Embeddings.Values.Sum(e => 4L * e.Chunks.Sum(c => c.Vector.Length))
        + Interlocked.Read(ref _droppedBytes)
        + Attachments.Values.Sum(a => Size(a.Attachment)) + AttachmentTrash.Sum(t => Size(t.Trashed.Attachment))
        + Extracts.Values.Sum(e => Size(e.Extract)) + (_graph?.Graph is { } graph ? Size(graph) : 0) + RebasedBytes
        + (Drive is { } drive ? drive.Listing.Files.Sum(f => 2L * (f.Key.Value.Length + f.Value.Path.Length) + 64) + drive.Links.Values.Sum(l => 2L * l.Targets.Sum(t => t.Target.Length + 4)) : 0);

    public void Touch(DateTime now) => Interlocked.Exchange(ref _lastUsed, now.Ticks);

    private volatile bool _deleted;

    /// <summary>Set once the vault is deleted (<see cref="VaultCatalog.DeleteVaultsAsync"/>), under both gates: a
    /// write or an indexing that was waiting for a gate then writes nothing, so nothing outlives the vault.</summary>
    public bool Deleted
    {
        get => _deleted;
        set => _deleted = value;
    }

    /// <summary>A keyed hash of the path: equal paths give equal ids, but the id reveals nothing else.</summary>
    public byte[] PathId(VaultPath path) => VaultCrypto.Mac(_pathKey, path.Value);

    /// <summary>Opens what a membership of this vault seals under the vault key for <paramref name="purpose"/> (its label,
    /// writers, writer ids: <see cref="VaultCatalog.SealForVault"/>), so that the writers of an entry can be shown
    /// without the vault key itself.</summary>
    internal byte[] OpenForMembership(string purpose, byte[] sealedBlob, string aad) => VaultCrypto.Open(_membershipKeys[purpose], sealedBlob, aad);

    /// <summary>Seals what the fetch log keeps of an entry of this vault under the vault key (<see cref="Curl.FetchLog"/>),
    /// as <see cref="VaultCatalog.SealForVault"/> does with <see cref="Curl.FetchLog.Purpose"/>.</summary>
    internal byte[] SealFetchLog(byte[] plain, string aad) => VaultCrypto.Seal(_fetchLogKey, plain, aad);

    internal byte[] OpenFetchLog(byte[] sealedBlob, string aad) => VaultCrypto.Open(_fetchLogKey, sealedBlob, aad);

    /// <summary>Seals the vault's write counts (<see cref="WriteActivity"/>) under the vault key, as
    /// <see cref="VaultCatalog.SealForVault"/> does with <see cref="WriteActivity.Purpose"/>.</summary>
    internal byte[] SealActivity(byte[] plain, string aad) => VaultCrypto.Seal(_activityKey, plain, aad);

    internal byte[] OpenActivity(byte[] sealedBlob, string aad) => VaultCrypto.Open(_activityKey, sealedBlob, aad);

    /// <summary>Seals an agent's proposal under the vault key (ADR 0171), bound by <paramref name="aad"/> to its id and vault.</summary>
    internal byte[] SealProposal(byte[] plain, string aad) => VaultCrypto.Seal(_proposalKey, plain, aad);

    internal byte[] OpenProposal(byte[] sealedBlob, string aad) => VaultCrypto.Open(_proposalKey, sealedBlob, aad);

    /// <summary>The revision is part of the context, so a blob only opens next to the revision it was written with.</summary>
    public byte[] SealNote(ObjectId docId, StoredNote note) => Seal($"note:{Id}:{docId}:{note.Revision}", Payload.From(note));

    /// <summary>Opens a note and checks that the document's path id belongs to the sealed path, so a
    /// swapped path id can't show a note under another path.</summary>
    public StoredNote OpenNote(SealedDocument doc)
    {
        var note = Open<NotePayload>($"note:{Id}:{doc.Id}:{doc.Revision}", doc.Blob).ToNote(doc.Revision);
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(PathId(note.Path), doc.PathId))
        {
            throw new InvalidDataException($"Path id of document {doc.Id} does not match its sealed path");
        }

        return note;
    }

    internal VaultMeta OpenMeta(byte[] blob) => Open<VaultMeta>($"vault:{Id}", blob);

    /// <summary>The vault's meta: its name, the embedding provider its owner chose (an explicit <c>internal</c> is kept as
    /// such, so that the vault stays on this server whatever the instance's default) and its display name. Written from
    /// the stored meta, opened with <see cref="OpenMeta"/>, never from this object's idea of it.</summary>
    internal byte[] SealMeta(VaultMeta meta) => Seal($"vault:{Id}", meta);

    public byte[] SealTrash(ObjectId docId, TrashedNote trashed) =>
        Seal($"trash:{Id}:{docId}", new TrashPayload(
            Payload.From(trashed.Note), trashed.Note.Revision, trashed.DeletedBy, trashed.DeletedAt, ChangesetPayload.From(trashed.Changeset),
            WriterRefPayload.VersionOf(trashed.Ref), WriterRefPayload.From(trashed.Ref)));

    public TrashedNote OpenTrash(SealedDocument doc)
    {
        var p = Open<TrashPayload>($"trash:{Id}:{doc.Id}", doc.Blob);
        return new TrashedNote(p.Note.ToNote(p.Revision), p.DeletedBy, p.DeletedAt, p.Changeset?.ToChangeset(), WriterRefPayload.Read(p.V, p.Ref));
    }

    public byte[] SealMove(ObjectId docId, MoveRecord move) =>
        Seal($"move:{Id}:{docId}", new MovePayload(
            move.From.Value, move.To.Value, move.MovedBy, move.MovedAt, ChangesetPayload.From(move.Changeset),
            WriterRefPayload.VersionOf(move.Ref), WriterRefPayload.From(move.Ref)));

    public MoveRecord OpenMove(SealedDocument doc)
    {
        var p = Open<MovePayload>($"move:{Id}:{doc.Id}", doc.Blob);
        return new MoveRecord(Payload.Path(p.From), Payload.Path(p.To), p.MovedBy, p.MovedAt, p.Changeset?.ToChangeset(), WriterRefPayload.Read(p.V, p.Ref));
    }

    /// <summary>An attachment's record, bound to its revision as a note is (<see cref="SealNote"/>).</summary>
    public byte[] SealAttachment(ObjectId docId, StoredAttachment attachment) =>
        Seal($"attachment:{Id}:{docId}:{attachment.Revision}", AttachmentPayload.From(attachment));

    /// <summary>Opens an attachment's record and checks its path against the document's path id, as for notes.</summary>
    public StoredAttachment OpenAttachment(SealedDocument doc)
    {
        var attachment = Open<AttachmentPayload>($"attachment:{Id}:{doc.Id}:{doc.Revision}", doc.Blob).ToAttachment(doc.Revision);
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(PathId(attachment.Path), doc.PathId))
        {
            throw new InvalidDataException($"Path id of attachment {doc.Id} does not match its sealed path");
        }

        return attachment;
    }

    public byte[] SealAttachmentTrash(ObjectId docId, TrashedAttachment trashed) =>
        Seal($"attachtrash:{Id}:{docId}", new AttachmentTrashPayload(
            AttachmentPayload.From(trashed.Attachment), trashed.Attachment.Revision, trashed.DeletedBy, trashed.DeletedAt, ChangesetPayload.From(trashed.Changeset),
            WriterRefPayload.VersionOf(trashed.Ref), WriterRefPayload.From(trashed.Ref)));

    public TrashedAttachment OpenAttachmentTrash(SealedDocument doc)
    {
        var p = Open<AttachmentTrashPayload>($"attachtrash:{Id}:{doc.Id}", doc.Blob);
        return new TrashedAttachment(
            p.Attachment.ToAttachment(p.Revision), p.DeletedBy, DateTime.SpecifyKind(p.DeletedAt, DateTimeKind.Utc), p.Changeset?.ToChangeset(), WriterRefPayload.Read(p.V, p.Ref));
    }

    /// <summary>A keyed hash of an attachment's bytes: the id its blob is stored under. Equal bytes give equal ids
    /// within the vault, so they are stored once; without the vault key the id can't be matched to known content.</summary>
    public byte[] BlobId(ReadOnlySpan<byte> bytes) => VaultCrypto.Mac(_blobKey, bytes);

    /// <summary>The bytes as they are, sealed under the blob's id: the context binds them to it and to the vault.</summary>
    public byte[] SealBlob(byte[] blobId, ReadOnlySpan<byte> bytes) => VaultCrypto.Seal(_contentKey, bytes, BlobContext(blobId));

    /// <summary>Opens a blob and checks the bytes against its id, so bytes changed in the database don't open.</summary>
    public byte[] OpenBlob(BlobDocument doc)
    {
        var bytes = VaultCrypto.Open(_contentKey, doc.Blob, BlobContext(doc.BlobId));
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(BlobId(bytes), doc.BlobId))
        {
            throw new InvalidDataException($"Blob {doc.Id} does not match its id");
        }

        return bytes;
    }

    private string BlobContext(byte[] blobId) => $"blob:{Id}:{Convert.ToBase64String(blobId)}";

    /// <summary>
    /// The blob id of a file larger than 15 MB, from the SHA-256 of its bytes, computed while they stream in: equal
    /// bytes still get equal ids within the vault. Under a key of its own, derived from the vault key beside the blob-id
    /// key, not under that key with a prefix: a blob's id is the keyed hash of whatever bytes it holds, so a small file
    /// holding exactly the prefix and a hash would get the id of the large file with that hash, and one upload could
    /// stand in for the other. A re-keying computes it from the hash in the head, never reading a chunk.
    /// </summary>
    public byte[] LargeBlobId(ReadOnlySpan<byte> sha256) => VaultCrypto.Mac(_largeBlobKey, sha256);

    /// <summary>A large file's head, sealed under the content key and bound to its blob id as a blob is
    /// (<see cref="BlobContext"/>).</summary>
    internal byte[] SealLargeBlobHead(byte[] blobId, LargeBlobHead head) => Seal(BlobContext(blobId), head);

    /// <summary>
    /// Opens a large file's head and checks it: its format, the chunk count against the one in the clear, a size the
    /// count and chunk size can hold, and its id against the hash it names. A blob whose <c>chunks</c> field was added or
    /// taken away doesn't open either way: a blob's bytes don't parse as a head whose id is their keyed hash, nor does a
    /// head's id match the keyed hash of its sealed bytes (<see cref="OpenBlob"/>), the two ids being under different keys.
    /// </summary>
    internal LargeBlobHead OpenLargeBlobHead(BlobDocument doc)
    {
        var head = Checked(Open<LargeBlobHead>(BlobContext(doc.BlobId), doc.Blob), doc.Chunks);
        if (!CryptographicOperations.FixedTimeEquals(LargeBlobId(head.Sha256), doc.BlobId)) throw new InvalidDataException($"Large blob {doc.Id} does not match its id");
        return head;
    }

    /// <summary>A head that holds together: its format, and a size that <paramref name="chunks"/> chunks hold, as the clear
    /// field gives their number.</summary>
    private static LargeBlobHead Checked(LargeBlobHead head, int? chunks)
    {
        if (head.Format != LargeBlobHead.Marker || head.Key is not { Length: VaultCrypto.KeySize } || head.Sha256 is not { Length: 32 }
            || head.ChunkSize <= 0 || head.Chunks < 1 || head.Chunks != chunks
            || head.Size <= (long)(head.Chunks - 1) * head.ChunkSize || head.Size > (long)head.Chunks * head.ChunkSize)
        {
            throw new InvalidDataException("A large blob's head does not hold together");
        }

        return head;
    }

    /// <summary>A chunk of a large file, under its data key, bound to the vault, the head's document id, its number and
    /// whether it is the last: swapped, moved to another file, renumbered or cut off, it doesn't open.</summary>
    internal byte[] SealChunk(byte[] dataKey, ObjectId headId, int n, bool last, ReadOnlySpan<byte> bytes) =>
        VaultCrypto.Seal(dataKey, bytes, ChunkContext(headId, n, last));

    internal byte[] OpenChunk(byte[] dataKey, ObjectId headId, int n, bool last, byte[] sealedChunk) =>
        VaultCrypto.Open(dataKey, sealedChunk, ChunkContext(headId, n, last));

    private string ChunkContext(ObjectId headId, int n, bool last) => $"chunk:{Id}:{headId}:{n}:{(last ? "last" : "more")}";

    /// <summary>A part of a PDF's analysis, bound to its blob's id and its part number: moved to another blob or part,
    /// it doesn't open.</summary>
    internal byte[] SealPdfAnalysis<T>(byte[] blobId, int part, T payload) => Seal(PdfAnalysisContext(blobId, part), payload);

    internal T OpenPdfAnalysis<T>(PdfAnalysisDocument doc) => Open<T>(PdfAnalysisContext(doc.BlobId, doc.Part), doc.Blob);

    private string PdfAnalysisContext(byte[] blobId, int part) => $"pdfa:{Id}:{Convert.ToBase64String(blobId)}:{part}";

    /// <summary>The pid of a drive's one settings document, for the unique index.</summary>
    internal byte[] DriveSettingsId() => VaultCrypto.Mac(_pathKey, "drive-settings:");

    /// <summary>The pid of part <paramref name="part"/> of the listing stored as <paramref name="generation"/> (its <c>rev</c>).</summary>
    internal byte[] DriveListingId(long generation, int part) => VaultCrypto.Mac(_pathKey, $"drive-listing:{generation}:{part}");

    /// <summary>Bound to the vault, the document and its revision, as the publishing record is.</summary>
    private string DriveSettingsContext(ObjectId docId, long revision) => $"drive-settings:{Id}:{docId}:{revision}";

    private string DriveListingContext(byte[] pid) => $"drive-listing:{Id}:{Convert.ToBase64String(pid)}";

    private string DriveLinksContext(byte[] pid) => $"drive-links:{Id}:{Convert.ToBase64String(pid)}";

    internal byte[] SealDriveSettings(ObjectId docId, long revision, Drives.DriveSettingsPayload payload) =>
        VaultCrypto.Seal(_driveSettingsKey, JsonSerializer.SerializeToUtf8Bytes(payload), DriveSettingsContext(docId, revision));

    internal Drives.DriveSettingsPayload OpenDriveSettings(SealedDocument doc)
    {
        if (!CryptographicOperations.FixedTimeEquals(DriveSettingsId(), doc.PathId)) throw new InvalidDataException($"Drive settings {doc.Id} do not have the vault's pid");
        return Parse<Drives.DriveSettingsPayload>(VaultCrypto.Open(_driveSettingsKey, doc.Blob, DriveSettingsContext(doc.Id, doc.Revision)));
    }

    /// <summary>A part of the listing under its pid, which binds it to its generation and number.</summary>
    internal byte[] SealDriveListing(byte[] pid, Drives.DriveListingPayload payload) =>
        VaultCrypto.Seal(_driveListingKey, JsonSerializer.SerializeToUtf8Bytes(payload), DriveListingContext(pid));

    /// <summary>Opens a part of the listing and checks its pid against its generation and the number it holds.</summary>
    internal Drives.DriveListingPayload OpenDriveListing(SealedDocument doc)
    {
        var p = Parse<Drives.DriveListingPayload>(VaultCrypto.Open(_driveListingKey, doc.Blob, DriveListingContext(doc.PathId)));
        if (!CryptographicOperations.FixedTimeEquals(DriveListingId(doc.Revision, p.Part), doc.PathId)) throw new InvalidDataException($"Pid of listing part {doc.Id} does not match its sealed part");
        return p;
    }

    /// <summary>A file's link targets, under its path id, as a note's extract is.</summary>
    internal byte[] SealDriveLinks(VaultPath path, Drives.DriveLinksPayload payload) =>
        VaultCrypto.Seal(_driveLinksKey, JsonSerializer.SerializeToUtf8Bytes(payload), DriveLinksContext(PathId(path)));

    /// <summary>Opens a file's link targets and checks its path against the document's path id.</summary>
    internal Drives.DriveLinksPayload OpenDriveLinks(SealedDocument doc)
    {
        var p = Parse<Drives.DriveLinksPayload>(VaultCrypto.Open(_driveLinksKey, doc.Blob, DriveLinksContext(doc.PathId)));
        if (!CryptographicOperations.FixedTimeEquals(PathId(Payload.Path(p.Path)), doc.PathId)) throw new InvalidDataException($"Path id of drive links {doc.Id} does not match its sealed path");
        return p;
    }

    /// <summary>The embeddings of a note, under the note's path id; the context binds them to that path.</summary>
    public byte[] SealEmbeddings(VaultPath path, NoteEmbeddings embeddings) =>
        Seal($"embeddings:{Id}:{Convert.ToBase64String(PathId(path))}", new EmbeddingsPayload(
            path.Value, embeddings.Version,
            [.. embeddings.Chunks.Select(c => new EmbeddedChunkPayload(c.StartLine, c.Hash, Convert.ToBase64String(Halves(c.Vector)), c.Part, c.Lang))],
            embeddings.Model, embeddings.Scheme,
            embeddings.Properties?.Select(e => new EmbeddedPropertyPayload(e.Name, e.Hash, Convert.ToBase64String(Halves(e.Vector)))).ToList(),
            embeddings.Semantic?.ToList()));

    public (VaultPath Path, NoteEmbeddings Embeddings) OpenEmbeddings(SealedDocument doc)
    {
        var p = Open<EmbeddingsPayload>($"embeddings:{Id}:{Convert.ToBase64String(doc.PathId)}", doc.Blob);
        var path = Payload.Path(p.Path);
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(PathId(path), doc.PathId))
        {
            throw new InvalidDataException($"Path id of embeddings {doc.Id} does not match its sealed path");
        }

        return (path, new NoteEmbeddings(
            p.Model ?? "arctic-m", p.Version, [.. p.Chunks.Select(c => new EmbeddedChunk(c.StartLine, c.Hash, Floats(Convert.FromBase64String(c.Vector)), c.Part, c.Lang))], p.Scheme,
            p.Properties?.Select(e => new EmbeddedProperty(e.Name, e.Hash, Floats(Convert.FromBase64String(e.Vector)))).ToList(), p.Semantic));
    }

    /// <summary>
    /// A note's extract (graph backend spec §4.1), under the note's path id as its embeddings are, with the SHA-256 of the
    /// content it was made from (<see cref="VersionToken.Hash"/>). <paramref name="scheme"/> is another than the current one
    /// only in tests.
    /// </summary>
    internal byte[] SealExtract(VaultPath path, string hash, LinkExtract extract, int scheme = LinkExtract.SchemeVersion) =>
        Seal(ExtractContext(PathId(path)), ExtractPayload.From(path, hash, scheme, extract));

    /// <summary>Opens an extract and checks its path against the document's path id, as <see cref="OpenEmbeddings"/> does.</summary>
    internal (VaultPath Path, string? Hash, int Scheme, LinkExtract Extract) OpenExtract(SealedDocument doc)
    {
        var p = Open<ExtractPayload>(ExtractContext(doc.PathId), doc.Blob);
        var path = Payload.Path(p.Path);
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(PathId(path), doc.PathId))
        {
            throw new InvalidDataException($"Path id of extract {doc.Id} does not match its sealed path");
        }

        return (path, p.Hash, p.Scheme, p.ToExtract());
    }

    private string ExtractContext(byte[] pathId) => $"links:{Id}:{Convert.ToBase64String(pathId)}";

    /// <summary>Vectors are stored as 16-bit floats, half the size; search precision doesn't need more.</summary>
    private static byte[] Halves(float[] vector)
    {
        var bytes = new byte[vector.Length * 2];
        for (var i = 0; i < vector.Length; i++) BitConverter.TryWriteBytes(bytes.AsSpan(i * 2), (Half)vector[i]);
        return bytes;
    }

    private static float[] Floats(byte[] bytes)
    {
        var vector = new float[bytes.Length / 2];
        for (var i = 0; i < vector.Length; i++) vector[i] = (float)BitConverter.ToHalf(bytes, i * 2);
        return vector;
    }

    /// <summary>A keyed hash of a checkpoint's name, for the unique index: names are unique per vault.</summary>
    public byte[] NameId(string name) => VaultCrypto.Mac(_pathKey, "checkpoint:" + name);

    /// <summary>A keyed hash of a note's content. Checkpoints store each content once per vault under it.</summary>
    public byte[] TextId(string content) => VaultCrypto.Mac(_textKey, content);

    /// <summary><paramref name="marks"/>: the Not for AI marks of its notes and attachments when it is made, sealed beside
    /// each, so that a file hidden then stays hidden in it after a move, a removal or a cleared mark (ADR 0153).</summary>
    public byte[] SealCheckpoint(ObjectId docId, Checkpoint checkpoint, IReadOnlyDictionary<VaultPath, byte[]> textIds, IReadOnlyDictionary<VaultPath, Protection> marks) =>
        Seal($"checkpoint:{Id}:{docId}", new CheckpointPayload(
            checkpoint.Name, checkpoint.Path.Value, checkpoint.Folder, checkpoint.CreatedBy, checkpoint.CreatedAt,
            [.. checkpoint.Notes.Select(n => new CheckpointNotePayload(
                n.Path.Value, n.Version, Convert.ToBase64String(textIds[n.Path]), Payload.NotForAi(marks.GetValueOrDefault(n.Path)), Payload.NotForAiBy(marks.GetValueOrDefault(n.Path)),
                checkpoint.Sources.GetValueOrDefault(n.Path)))],
            checkpoint.Attachments.Count == 0
                ? null
                : [.. checkpoint.Attachments.Select(a => new CheckpointAttachmentPayload(
                    a.Path.Value, AttachmentStatePayload.From(a.State), Payload.NotForAi(marks.GetValueOrDefault(a.Path)), Payload.NotForAiBy(marks.GetValueOrDefault(a.Path))))],
            WriterRefPayload.VersionOf(checkpoint.Ref), WriterRefPayload.From(checkpoint.Ref)));

    /// <summary>Opens a checkpoint and checks its name against the document's name id, as for notes and paths.</summary>
    public StoredCheckpoint OpenCheckpoint(SealedDocument doc)
    {
        var p = Open<CheckpointPayload>($"checkpoint:{Id}:{doc.Id}", doc.Blob);
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(NameId(p.Name), doc.PathId))
        {
            throw new InvalidDataException($"Name id of checkpoint {doc.Id} does not match its sealed name");
        }

        var checkpoint = new Checkpoint(
            p.Name, Payload.Path(p.Path), p.Folder, p.CreatedBy, DateTime.SpecifyKind(p.CreatedAt, DateTimeKind.Utc),
            [.. p.Notes.Select(n => new CheckpointNote(Payload.Path(n.Path), n.Version))])
        {
            Attachments = [.. (p.Attachments ?? []).Select(a => new CheckpointAttachment(Payload.Path(a.Path), a.State.ToState()))],
            Ref = WriterRefPayload.Read(p.V, p.Ref),
            Sources = p.Notes.Where(n => n.Source is not null).ToDictionary(n => Payload.Path(n.Path), n => n.Source!),
        };
        var marks = p.Notes.Select(n => (n.Path, Mark: Payload.Protection(null, null, n.NotForAi, n.NotForAiBy)))
            .Concat((p.Attachments ?? []).Select(a => (a.Path, Mark: Payload.Protection(null, null, a.NotForAi, a.NotForAiBy))))
            .Where(m => m.Mark is not null)
            .ToDictionary(m => Payload.Path(m.Path), m => m.Mark!);
        return new StoredCheckpoint(doc.Id, checkpoint, p.Notes.ToDictionary(n => Payload.Path(n.Path), n => Convert.FromBase64String(n.TextId)), marks);
    }

    /// <summary>The pid of the vault's one publishing record (<see cref="PublishingRecord"/>), for the unique index.</summary>
    public byte[] PublishingId() => VaultCrypto.Mac(_pathKey, "publishing:");

    /// <summary>Bound to the vault, the document and its revision, as a note is: an older revision put back doesn't open.</summary>
    private string PublishingContext(ObjectId docId, long revision) => $"publishing:{Id}:{docId}:{revision}";

    internal byte[] SealPublishing(ObjectId docId, long revision, PublishingRecord record) => Seal(PublishingContext(docId, revision), record);

    /// <summary>Opens the publishing record and checks the document's pid, as <see cref="OpenCheckpoint"/> checks its name id.</summary>
    internal PublishingRecord OpenPublishing(SealedDocument doc)
    {
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(PublishingId(), doc.PathId))
        {
            throw new InvalidDataException($"Publishing record {doc.Id} does not have the vault's pid");
        }

        return Open<PublishingRecord>(PublishingContext(doc.Id, doc.Revision), doc.Blob);
    }

    public byte[] SealText(byte[] textId, string content) => Seal($"cptext:{Id}:{Convert.ToBase64String(textId)}", new TextPayload(content));

    /// <summary>Opens a checkpoint's text; its id is the keyed hash of the content, so a changed text doesn't open.</summary>
    public string OpenText(SealedDocument doc)
    {
        var content = Open<TextPayload>($"cptext:{Id}:{Convert.ToBase64String(doc.PathId)}", doc.Blob).Content;
        if (!System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(TextId(content), doc.PathId))
        {
            throw new InvalidDataException($"Text {doc.Id} does not match its id");
        }

        return content;
    }

    /// <summary>
    /// For a re-keying run (<see cref="VaultCatalog"/>, rekeying design §3): opens a document of
    /// <paramref name="collection"/> under this object's key, with the AAD its clear fields give and without checking its
    /// <c>pid</c>, and seals what it holds under <paramref name="to"/>'s key, keeping <c>_id</c> and <c>rev</c>. The pid
    /// is computed under <paramref name="to"/> from what is sealed inside, whatever the stored one says; where the AAD
    /// holds the pid (embeddings, extracts, texts, blobs, analyses), the new seal has the new one; a blob's <c>bid</c> stands in for
    /// its pid, and an analysis's too, its part number for the revision (the blob's new id comes from <paramref name="ids"/>).
    /// A checkpoint or an attachment record sealed under another key than <paramref name="to"/>'s gets its text or blob
    /// ids through <paramref name="ids"/>; one not found there stays as it is, and is named in <c>Unmapped</c>. Null if
    /// the document doesn't open.
    /// </summary>
    internal Resealed? Reseal(string collection, SealedDocument doc, UnlockedVault to, RekeyIds ids, bool seal = true)
    {
        var context = collection switch
        {
            "notes" => $"note:{Id}:{doc.Id}:{doc.Revision}",
            "trash" => $"trash:{Id}:{doc.Id}",
            "moves" => $"move:{Id}:{doc.Id}",
            "embeddings" => $"embeddings:{Id}:{Convert.ToBase64String(doc.PathId)}",
            "links" => ExtractContext(doc.PathId),
            "checkpoints" => $"checkpoint:{Id}:{doc.Id}",
            "checkpoint_texts" => $"cptext:{Id}:{Convert.ToBase64String(doc.PathId)}",
            "attachments" => $"attachment:{Id}:{doc.Id}:{doc.Revision}",
            "attachment_trash" => $"attachtrash:{Id}:{doc.Id}",
            "blobs" => BlobContext(doc.PathId),
            "pdf_analyses" => PdfAnalysisContext(doc.PathId, (int)doc.Revision),
            "publishing" => PublishingContext(doc.Id, doc.Revision),
            "drives" => DriveSettingsContext(doc.Id, doc.Revision),
            "drive_listings" => DriveListingContext(doc.PathId),
            "drive_links" => DriveLinksContext(doc.PathId),
            _ => throw new ArgumentException($"No sealed documents in {collection}", nameof(collection)),
        };
        byte[] plain;
        try
        {
            plain = VaultCrypto.Open(KeyOf(collection), doc.Blob, context);
        }
        catch (System.Security.Cryptography.CryptographicException)
        {
            return null;
        }

        try
        {
            switch (collection)
            {
                case "notes":
                    return Same(Payload.Path(Parse<NotePayload>(plain).Path));
                case "trash":
                    return Same(Payload.Path(Parse<TrashPayload>(plain).Note.Path));
                case "moves":
                    return Same(Payload.Path(Parse<MovePayload>(plain).From));
                case "embeddings":
                {
                    var path = Payload.Path(Parse<EmbeddingsPayload>(plain).Path);
                    var pid = to.PathId(path);
                    return new Resealed(pid, PathId(path), SealPlain($"embeddings:{Id}:{Convert.ToBase64String(pid)}"), null, []);
                }

                case "links":
                {
                    var path = Payload.Path(Parse<ExtractPayload>(plain).Path);
                    var pid = to.PathId(path);
                    return new Resealed(pid, PathId(path), SealPlain(ExtractContext(pid)), null, []);
                }

                case "checkpoints":
                {
                    var p = Parse<CheckpointPayload>(plain);
                    var (pid, from) = (to.NameId(p.Name), NameId(p.Name));
                    if (ReferenceEquals(this, to)) return new Resealed(pid, from, SealPlain(context), null, []);
                    var unmapped = new List<string>();
                    var notes = p.Notes.Select(n => n with { TextId = Map(n.TextId, ids.Texts, unmapped) }).ToList();
                    var attachments = p.Attachments?.Select(a => a with { State = MapBlobId(a.State, ids, unmapped) }).ToList();
                    return new Resealed(pid, from, seal ? to.Seal(context, p with { Notes = notes, Attachments = attachments }) : [], null, unmapped);
                }

                case "attachments":
                {
                    var p = Parse<AttachmentPayload>(plain);
                    var path = Payload.Path(p.Path);
                    if (ReferenceEquals(this, to)) return Same(path);
                    var unmapped = new List<string>();
                    var mapped = MapBlobIds(p, ids, unmapped);
                    return new Resealed(to.PathId(path), PathId(path), seal ? to.Seal(context, mapped) : [], null, unmapped);
                }

                case "attachment_trash":
                {
                    var p = Parse<AttachmentTrashPayload>(plain);
                    var path = Payload.Path(p.Attachment.Path);
                    if (ReferenceEquals(this, to)) return Same(path);
                    var unmapped = new List<string>();
                    var mapped = p with { Attachment = MapBlobIds(p.Attachment, ids, unmapped) };
                    return new Resealed(to.PathId(path), PathId(path), seal ? to.Seal(context, mapped) : [], null, unmapped);
                }

                case "blobs" when doc.Revision > 0:
                {
                    // A large file's head, its chunk count standing in for the revision: its id comes from the hash it
                    // seals, and only it is sealed again. The chunks stay as they are: under the file's own data key,
                    // bound to the head's _id, which the update keeps.
                    var head = Checked(Parse<LargeBlobHead>(plain), (int)doc.Revision);
                    var pid = to.LargeBlobId(head.Sha256);
                    return new Resealed(pid, LargeBlobId(head.Sha256), SealPlain(to.BlobContext(pid)), null, []) { Sha256 = seal ? null : head.Sha256 };
                }

                case "blobs":
                {
                    var pid = to.BlobId(plain);
                    return new Resealed(pid, BlobId(plain), SealPlain(to.BlobContext(pid)), null, []) { Bytes = seal ? null : plain };
                }

                case "pdf_analyses":
                {
                    // Bound to its blob's id, which only the blobs' pass can map; the part number stays.
                    if (ReferenceEquals(this, to)) return new Resealed(doc.PathId, doc.PathId, SealPlain(context), null, []);
                    var unmapped = new List<string>();
                    var pid = Convert.FromBase64String(Map(Convert.ToBase64String(doc.PathId), ids.Blobs, unmapped));
                    return new Resealed(pid, doc.PathId, SealPlain(to.PdfAnalysisContext(pid, (int)doc.Revision)), null, unmapped);
                }

                case "publishing":
                    // Read, so that a record that opens but doesn't parse counts as damaged; its context keeps the revision.
                    Parse<PublishingRecord>(plain);
                    return new Resealed(to.PublishingId(), PublishingId(), SealPlain(context), null, []);

                case "drives":
                    Parse<Drives.DriveSettingsPayload>(plain);
                    return new Resealed(to.DriveSettingsId(), DriveSettingsId(), SealPlain(context), null, []);

                case "drive_listings":
                {
                    var part = Parse<Drives.DriveListingPayload>(plain).Part;
                    var pid = to.DriveListingId(doc.Revision, part);
                    return new Resealed(pid, DriveListingId(doc.Revision, part), SealPlain(DriveListingContext(pid)), null, []);
                }

                case "drive_links":
                {
                    var path = Payload.Path(Parse<Drives.DriveLinksPayload>(plain).Path);
                    var pid = to.PathId(path);
                    return new Resealed(pid, PathId(path), SealPlain(DriveLinksContext(pid)), null, []);
                }

                default:
                {
                    var content = Parse<TextPayload>(plain).Content;
                    var pid = to.TextId(content);
                    return new Resealed(pid, TextId(content), SealPlain($"cptext:{Id}:{Convert.ToBase64String(pid)}"), content, []);
                }
            }
        }
        catch (Exception e) when (e is JsonException or InvalidDataException or NullReferenceException)
        {
            // It opened, but what it holds can't be read: no pid can be computed for it.
            return null;
        }

        Resealed Same(VaultPath path) => new(to.PathId(path), PathId(path), SealPlain(context), null, []);

        // Without seal (only the pids are wanted), the blob stays empty.
        byte[] SealPlain(string newContext) => seal ? VaultCrypto.Seal(to.KeyOf(collection), plain, newContext) : [];
    }

    /// <summary>The key a collection's documents are sealed under: a drive's under keys of their own (<see cref="Drives.DriveStore"/>), the rest under the content key.</summary>
    private byte[] KeyOf(string collection) => collection switch
    {
        "drives" => _driveSettingsKey,
        "drive_listings" => _driveListingKey,
        "drive_links" => _driveLinksKey,
        _ => _contentKey,
    };

    /// <summary>
    /// The ids keyed by content that a re-keying run has learnt, base64 of the id under the old key → the id under the
    /// new one: checkpoint texts' (<see cref="TextId"/>) and blobs' (<see cref="BlobId"/>). Their passes come first, so
    /// the documents that name them find every one.
    /// </summary>
    internal sealed class RekeyIds
    {
        public Dictionary<string, byte[]> Texts { get; } = new(StringComparer.Ordinal);

        public Dictionary<string, byte[]> Blobs { get; } = new(StringComparer.Ordinal);
    }

    /// <summary>What <see cref="Reseal"/> made of a document: its pid and blob under the new key, the pid it should have
    /// had under the key it opened with, a text's content, and the text or blob ids it names that had no new one.</summary>
    internal sealed record Resealed(byte[] PathId, byte[] FromPathId, byte[] Blob, string? Content, IReadOnlyList<string> Unmapped)
    {
        /// <summary>A blob's bytes when it was opened but not sealed (<c>seal: false</c>): its id under the old key is
        /// computed from them.</summary>
        public byte[]? Bytes { get; init; }

        /// <summary>A large file's hash when its head was opened but not sealed: its id under the old key is computed
        /// from it.</summary>
        public byte[]? Sha256 { get; init; }
    }

    /// <summary>Every blob id an attachment record names, current and history, mapped to the new key's.</summary>
    private static AttachmentPayload MapBlobIds(AttachmentPayload p, RekeyIds ids, List<string> unmapped) => p with
    {
        Current = MapBlobId(p.Current, ids, unmapped),
        History = [.. p.History.Select(h => h with { State = MapBlobId(h.State, ids, unmapped) })],
    };

    /// <summary>
    /// The one place a sealed reference to a blob is mapped to the new key's id when a vault is re-keyed: whatever comes
    /// to hold attachment states (records, their trash, checkpoints) maps each state through it.
    /// </summary>
    private static AttachmentStatePayload MapBlobId(AttachmentStatePayload state, RekeyIds ids, List<string> unmapped) =>
        state with { BlobId = Map(state.BlobId, ids.Blobs, unmapped) };

    /// <summary>An id under the old key mapped to the new key's; one not found stays as it is, named in <paramref name="unmapped"/>.</summary>
    private static string Map(string id, Dictionary<string, byte[]> ids, List<string> unmapped)
    {
        if (ids.TryGetValue(id, out var mapped)) return Convert.ToBase64String(mapped);
        unmapped.Add(id);
        return id;
    }

    private static T Parse<T>(byte[] plain) => JsonSerializer.Deserialize<T>(plain) ?? throw new InvalidDataException("Empty payload");

    private byte[] Seal<T>(string context, T payload) =>
        VaultCrypto.Seal(_contentKey, JsonSerializer.SerializeToUtf8Bytes(payload), context);

    private T Open<T>(string context, byte[] blob) =>
        JsonSerializer.Deserialize<T>(VaultCrypto.Open(_contentKey, blob, context))
        ?? throw new InvalidDataException($"Empty payload in {context}");

    private static long Size(StoredNote n) => 2L * (n.Content.Length + n.History.Sum(h => h.Content.Length)) + Size(n.Authorship);

    /// <summary>A run's two ints, each write's label and a rough allowance for its reference and time.</summary>
    private static long Size(Authorship? a) => a is null ? 0 : 8L * a.Runs.Count + a.Writes.Sum(w => 2L * w.Label.Length + WriteBytes);

    private const long WriteBytes = 96;

    /// <summary>A record's strings and a rough allowance per state for the rest.</summary>
    private static long Size(StoredAttachment a) => 2L * (a.Path.Value.Length + a.LastWriter.Length) + StateBytes * (1 + a.History.Count);

    private const long StateBytes = 256;

    /// <summary>A link's text about twice (its raw text and the parts cut from it), and the rest of its record as measured.</summary>
    private static long Size(LinkExtract e) =>
        e.Links.Sum(l => 4L * l.Raw.Length + ExtractLinkBytes) + 2L * (e.Aliases.Sum(a => a.Length) + e.Tags.Sum(t => t.Length));

    /// <summary>The nodes' keys and titles, the edges, and each link resolved; the extracts it shares are counted above.</summary>
    private static long Size(LinkGraph g) =>
        g.Nodes.Sum(n => 2L * (n.Key.Length + n.Title.Length) + NodeBytes) + g.Edges.Sum(e => EdgeBytes + 4L * e.Lines.Count)
        + g.Extracts.Values.Sum(e => (long)e.Links.Count) * GraphLinkBytes;

    // Measured on notes of short links (`[[a]]`, one a line): about 156 bytes a link in the extract, 84 in the graph.
    private const long ExtractLinkBytes = 136;

    private const long GraphLinkBytes = 84;

    private const long NodeBytes = 96;

    private const long EdgeBytes = 64;
}

internal sealed record ChangesetPayload(string Id, DateTime Started)
{
    public static ChangesetPayload? From(Changeset? c) => c is null ? null : new(c.Id, c.Started);

    public Changeset ToChangeset() => new(Id, DateTime.SpecifyKind(Started, DateTimeKind.Utc));
}

/// <summary>
/// A writer reference as sealed in every payload that carries a writer (collab design §8.1), beside a payload version
/// <c>v</c>: the owner's <c>{owner: true, kind, id}</c> (no id for a session or the server), a member's
/// <c>{writer, kind}</c> and nothing else. Without <c>v</c> a payload was written before 0.3.0 and is read as the
/// owner's (<see cref="WriterRef.Legacy"/>); with <c>v</c> but no reference, as unknown, never as the owner's.
/// </summary>
internal sealed record WriterRefPayload(
    [property: JsonPropertyName("owner"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Owner,
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("id"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Id = null,
    [property: JsonPropertyName("writer"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Writer = null)
{
    /// <summary>The payload version of 0.3.0, the first with references.</summary>
    public const int Version = 2;

    public static WriterRef Read(int? v, WriterRefPayload? r) =>
        v is null ? WriterRef.Legacy
        : r is null ? WriterRef.Unknown
        : r.Owner ? WriterRef.ForOwner(r.Kind, r.Id)
        : WriterRef.ForMember(r.Writer ?? "", r.Kind);

    /// <summary>The <c>v</c> to seal with <paramref name="reference"/>: none for a legacy entry, so that it still reads
    /// as the owner's after a rewrap (a note's next write keeps its history entries).</summary>
    public static int? VersionOf(WriterRef? reference) => reference is { IsLegacy: true } ? null : Version;

    /// <summary>The reference to seal; none for a legacy or unknown entry (and for none, which a store refuses first).</summary>
    public static WriterRefPayload? From(WriterRef? reference) =>
        reference is null || reference.IsLegacy || reference.IsUnknown ? null
        : reference.Owner ? new(true, reference.Kind, reference.Id)
        : new(false, reference.Kind, Writer: reference.Writer);
}

/// <remarks>V and Ref (<see cref="WriterRefPayload"/>) per entry: an entry keeps the reference it was written with.</remarks>
internal sealed record HistoryPayload(
    string Content, string WrittenBy, DateTime WrittenAt, ChangesetPayload? Changeset = null,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null,
    [property: JsonPropertyName("msg"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Message = null,
    [property: JsonPropertyName("gap"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Gap = null,
    [property: JsonPropertyName("loss"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? BeforeLoss = null);

/// <remarks>Changeset is missing in notes written before step 6b; such a state joins no changeset. Restored is
/// missing unless set (<see cref="StoredNote.Restored"/>), so a note that wasn't restored is sealed as before; so is Copied
/// (<see cref="StoredNote.Copied"/>), and so are the read-only marks, ro and roBy (ADR 0147), and the Not for AI marks,
/// nfai and nfaiBy (ADR 0148; <see cref="Kumbu.Core.Notes.Protection"/>), and src, what a source keeps about its
/// external note (ADR 0176; <see cref="SourcePayload"/>).</remarks>
internal sealed record NotePayload(
    string Path, string Content, string LastWriter, DateTime LastWriteAt, List<HistoryPayload> History, string? SeedContent,
    ChangesetPayload? Changeset = null,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Restored = null,
    [property: JsonPropertyName("msg"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Message = null,
    [property: JsonPropertyName("created"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? CreatedAt = null,
    [property: JsonPropertyName("createdLeast"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? CreatedAtLeast = null,
    [property: JsonPropertyName("by"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] AuthorshipPayload? By = null,
    [property: JsonPropertyName("copied"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Copied = null,
    [property: JsonPropertyName("ro"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? ReadOnly = null,
    [property: JsonPropertyName("roBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? ReadOnlyBy = null,
    [property: JsonPropertyName("nfai"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAi = null,
    [property: JsonPropertyName("nfaiBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? NotForAiBy = null,
    [property: JsonPropertyName("src"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SourcePayload? Src = null,
    [property: JsonPropertyName("travels"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] TravelsPayload? Travels = null)
{
    public StoredNote ToNote(long revision) => new(
        Payload.Path(Path), Content, revision, LastWriter, DateTime.SpecifyKind(LastWriteAt, DateTimeKind.Utc),
        [.. History.Select(h => new HistoryEntry(
            h.Content, h.WrittenBy, DateTime.SpecifyKind(h.WrittenAt, DateTimeKind.Utc), h.Changeset?.ToChangeset(), WriterRefPayload.Read(h.V, h.Ref), h.Message, h.Gap == true, h.BeforeLoss == true))],
        SeedContent, Changeset?.ToChangeset(), WriterRefPayload.Read(V, Ref), Restored == true, Message,
        CreatedAt is { } created ? DateTime.SpecifyKind(created, DateTimeKind.Utc) : null, CreatedAtLeast == true, By?.ToAuthorship(), Copied == true,
        Payload.Protection(ReadOnly, ReadOnlyBy, NotForAi, NotForAiBy), Src?.ToSource(), Travels?.ToTravels());
}

/// <summary>A note's <see cref="Kumbu.Core.Notes.Travels"/> as sealed.</summary>
internal sealed record TravelsPayload(
    [property: JsonPropertyName("from")] List<TravelsPlacePayload> Places, [property: JsonPropertyName("here")] DateTime Here,
    [property: JsonPropertyName("links"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Dictionary<string, TravelsLeftPayload>? Links = null,
    [property: JsonPropertyName("part"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] bool Partial = false)
{
    public static TravelsPayload? From(Travels? t) => t is null ? null : new(
        [.. t.Places.Select(p => new TravelsPlacePayload(p.Path.Value, p.Since, p.Until))], t.Here,
        t.Links.Count == 0 ? null : t.Links.ToDictionary(l => l.Key, l => new TravelsLeftPayload(l.Value.To?.Value, l.Value.From.Value, l.Value.At), StringComparer.Ordinal), t.Partial);

    public Travels ToTravels() => new(
        [.. Places.Select(p => new Travels.Place(Payload.Path(p.Path), DateTime.SpecifyKind(p.Since, DateTimeKind.Utc), DateTime.SpecifyKind(p.Until, DateTimeKind.Utc)))], DateTime.SpecifyKind(Here, DateTimeKind.Utc),
        (Links ?? []).ToDictionary(
            l => l.Key, l => new Travels.Left(l.Value.To is null ? null : Payload.Path(l.Value.To), Payload.Path(l.Value.From), DateTime.SpecifyKind(l.Value.At, DateTimeKind.Utc)),
            StringComparer.Ordinal), Partial);
}

internal sealed record TravelsPlacePayload(
    [property: JsonPropertyName("p")] string Path, [property: JsonPropertyName("since")] DateTime Since, [property: JsonPropertyName("until")] DateTime Until);

internal sealed record TravelsLeftPayload(
    [property: JsonPropertyName("to"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? To,
    [property: JsonPropertyName("in")] string From, [property: JsonPropertyName("at")] DateTime At);

/// <summary>A note's <see cref="NoteSource"/> as sealed: its languages by code, each with its title, revision and time.</summary>
internal sealed record SourcePayload(
    [property: JsonPropertyName("type")] string Type,
    [property: JsonPropertyName("item")] string? Item,
    [property: JsonPropertyName("languages")] Dictionary<string, SourceLanguagePayload> Languages,
    [property: JsonPropertyName("main")] string Main,
    [property: JsonPropertyName("bodies")] Dictionary<string, string> Bodies,
    [property: JsonPropertyName("images"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Dictionary<string, SourceImagePayload>? Images = null,
    [property: JsonPropertyName("zotero"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ZoteroSource? Zotero = null,
    [property: JsonPropertyName("facts"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SourceFacts? Facts = null)
{
    public static SourcePayload? From(NoteSource? s) => s is null ? null : new(
        s.Type, s.Item, s.Languages.ToDictionary(l => l.Key, l => new SourceLanguagePayload(l.Value.Title, l.Value.Revision, l.Value.At)), s.Main,
        s.Bodies.ToDictionary(b => b.Key, b => b.Value),
        s.Images?.ToDictionary(i => i.Key, i => new SourceImagePayload(i.Value.Stored, i.Value.Sha1, i.Value.Author, i.Value.Licence)), s.Zotero, s.Facts);

    public NoteSource ToSource() => new(
        Type, Item, Languages.ToDictionary(l => l.Key, l => new SourceLanguage(l.Value.Title, l.Value.Revision, DateTime.SpecifyKind(l.Value.At, DateTimeKind.Utc))),
        Main, Bodies, Images?.ToDictionary(i => i.Key, i => new SourceImage(i.Value.Stored, i.Value.Sha1, i.Value.Author, i.Value.Licence)), Zotero, Facts);
}

internal sealed record SourceImagePayload(
    [property: JsonPropertyName("stored")] string Stored, [property: JsonPropertyName("sha1")] string Sha1,
    [property: JsonPropertyName("author")] string Author, [property: JsonPropertyName("licence")] string Licence);

internal sealed record SourceLanguagePayload(
    [property: JsonPropertyName("title")] string Title, [property: JsonPropertyName("revision")] long Revision, [property: JsonPropertyName("at")] DateTime At);

/// <summary>
/// Who wrote which line (<see cref="Authorship"/>, blame spec §5.3), compact: each write as <c>[label, ref, at]</c>, the
/// runs as one flat array <c>[lines, write, lines, write, …]</c>. The reference is a <see cref="WriterRefPayload"/>,
/// <c>"legacy"</c> for a write from before references (backfilled from such a history entry), or null for one sealed
/// without a reference, so that each reads back as it was.
/// </summary>
internal sealed record AuthorshipPayload(
    [property: JsonPropertyName("h")] string Hash,
    [property: JsonPropertyName("w")] List<JsonElement[]> Writes,
    [property: JsonPropertyName("r")] List<int> Runs,
    [property: JsonPropertyName("e"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTime? Earlier = null,
    [property: JsonPropertyName("d"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Dropped = null)
{
    private const string Legacy = "legacy";

    public static AuthorshipPayload? From(Authorship? a) => a is null ? null : new(
        a.Hash,
        [.. a.Writes.Select(w => new[]
        {
            JsonSerializer.SerializeToElement(w.Label),
            w.Ref is { IsLegacy: true } ? JsonSerializer.SerializeToElement(Legacy) : JsonSerializer.SerializeToElement(WriterRefPayload.From(w.Ref)),
            JsonSerializer.SerializeToElement(w.At),
        })],
        [.. a.Runs.SelectMany(r => new[] { r.Lines, r.Write })],
        a.Earlier, a.Dropped ? true : null);

    public Authorship ToAuthorship() => new(
        Hash, Earlier is { } earlier ? DateTime.SpecifyKind(earlier, DateTimeKind.Utc) : null, Dropped == true,
        [.. Writes.Select(w => new Authorship.Write(
            w[0].GetString() ?? "",
            w[1].ValueKind == JsonValueKind.String && w[1].GetString() == Legacy ? WriterRef.Legacy
            : WriterRefPayload.Read(WriterRefPayload.Version, w[1].Deserialize<WriterRefPayload>()),
            DateTime.SpecifyKind(w[2].GetDateTime(), DateTimeKind.Utc)))],
        [.. Runs.Chunk(2).Select(r => new Authorship.Run(r[0], r[1]))]);
}

/// <remarks>Changeset is missing in records written before moves and removals carried one (and omitted when null).</remarks>
internal sealed record TrashPayload(
    NotePayload Note, long Revision, string DeletedBy, DateTime DeletedAt,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] ChangesetPayload? Changeset = null,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null);

/// <remarks>Changeset as in <see cref="TrashPayload"/>.</remarks>
internal sealed record MovePayload(
    string From, string To, string MovedBy, DateTime MovedAt,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] ChangesetPayload? Changeset = null,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null);

/// <remarks>Embeddings: the embedding provider the owner chose; missing (vaults before the overnight round, or never
/// chosen) or null is the instance's default (<see cref="EmbeddingsOptions.Default"/>). Up to 0.2.2 an explicit
/// <c>internal</c> was stored as null too. DisplayName: what callers see the vault as, once its owner renamed it; missing
/// otherwise. EmbeddingsKey: the owner's own TensorX key, while Embeddings is <c>tensorx-byok</c>; it stays when the admin
/// switches BYOK off, so that switching it on again restores the vault. EmbeddingsKeyId: the id the owner's key had when
/// the copy was made; the copy counts only while it is her key's id now. Semantic: the properties searched by meaning
/// (ADR 0054), once the owner changed the list; missing for <see cref="Kumbu.Core.Search.PropertyTexts.Defaults"/>.
/// ReadOnly and ReadOnlyBy: the read-only marks (ADR 0147), the owner's and the members' own by membership id; missing for
/// none. NotForAi: true once the owner marked the vault Not for AI (ADR 0144); missing otherwise. Adult: true once the owner
/// marked the vault adult (ADR 0186); missing otherwise. AiPolicy: the owner's limit on AI actions (ADR 0214); missing for
/// none. Name, in every stored
/// path, never changes after creation.</remarks>
internal sealed record VaultMeta(
    string Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Embeddings = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? DisplayName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EmbeddingsKey = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? EmbeddingsKeyId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? Semantic = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? ReadOnly = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? ReadOnlyBy = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAi = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Adult = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Ai.AiPolicy? AiPolicy = null)
{
    [JsonIgnore]
    public string Shown => DisplayName ?? Name;
}

/// <remarks>Part is missing in embeddings written before structural chunking: they had one chunk per start line. Lang is
/// missing for every chunk of a note's own text.</remarks>
internal sealed record EmbeddedChunkPayload(
    int StartLine, string Hash, string Vector, int Part = 0, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Lang = null);

internal sealed record EmbeddedPropertyPayload(string Name, string Hash, string Vector);

/// <remarks>Model is missing in embeddings written before step 7b; step 7 had only arctic-m. Scheme is missing in
/// embeddings written before structural chunking, Properties in those written before embeddable properties, Semantic in
/// those embedded under the default list.</remarks>
internal sealed record EmbeddingsPayload(
    string Path, string Version, List<EmbeddedChunkPayload> Chunks, string? Model = null, string? Scheme = null, List<EmbeddedPropertyPayload>? Properties = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? Semantic = null);

/// <summary>
/// A note's extract as sealed (graph backend spec §4.1): its path and the SHA-256 of the content it was made from (null in
/// an extract sealed before it held the hash, which is then parsed anew), the scheme it was made with, then what
/// <see cref="LinkExtract"/> holds. A link keeps every part of its source text, so that <c>mv</c>'s rewrite
/// (<see cref="Kumbu.Core.Notes.NoteMover.Rewrites"/>) works on a stored one as on a parsed one; a time is held as its
/// text, its offset included.
/// </summary>
internal sealed record ExtractPayload(
    string Path, string? Hash, int Scheme, List<LinkPayload> Links, List<string> Aliases, List<string> Tags,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? When = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Until = null)
{
    public static ExtractPayload From(VaultPath path, string hash, int scheme, LinkExtract e) => new(
        path.Value, hash, scheme, [.. e.Links.Select(LinkPayload.From)], [.. e.Aliases], [.. e.Tags], Text(e.When), Text(e.Until));

    public LinkExtract ToExtract() => new(
        [.. (Links ?? throw new InvalidDataException("An extract without links")).Select(l => l.ToLink())],
        Aliases ?? throw new InvalidDataException("An extract without aliases"), Tags ?? throw new InvalidDataException("An extract without tags"),
        Time(When), Time(Until));

    private static string? Text(CalendarTime? time) => time switch
    {
        null => null,
        { Offset: null } => time.Write(),
        { Offset: var o } when o == TimeSpan.Zero => time.Write() + "Z",
        { Offset: { } o } => time.Write() + (o < TimeSpan.Zero ? "-" : "+") + o.Duration().ToString(@"hh\:mm", System.Globalization.CultureInfo.InvariantCulture),
    };

    private static CalendarTime? Time(string? text) =>
        text is null ? null : CalendarTime.TryParse(text, out var time) ? time : throw new InvalidDataException($"Invalid time in an extract: {text}");
}

/// <summary>A link of an extract: <c>w</c> a wikilink with its alias, <c>m</c> a Markdown link with its text,
/// destination and rest as written.</summary>
internal sealed record LinkPayload(
    string Kind, bool Embed, string Target, string Subpath, int Line, int Start, string Raw,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Alias = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Text = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Destination = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Rest = null)
{
    public static LinkPayload From(NoteLink link) => link switch
    {
        WikiLink w => new("w", w.Embed, w.Target, w.Subpath, w.Line, w.Start, w.Raw, Alias: w.Alias),
        MarkdownLink m => new("m", m.Embed, m.Target, m.Subpath, m.Line, m.Start, m.Raw, Text: m.Text, Destination: m.Destination, Rest: m.Rest),
        _ => throw new ArgumentException($"No such link: {link.GetType().Name}", nameof(link)),
    };

    public NoteLink ToLink() => Kind switch
    {
        "w" => new WikiLink(Line, Start, Raw, Embed, Target, Subpath, Alias ?? ""),
        "m" => new MarkdownLink(Line, Start, Raw, Target, Subpath, Text ?? "", Destination ?? "", Rest ?? "", Embed),
        _ => throw new InvalidDataException($"Unknown link kind in an extract: {Kind}"),
    };
}

/// <summary>A chunk's vector, with the hash of the text it was made from, to reuse it while the text stays. A chunk
/// is keyed by its start line (a PDF's page) and its <paramref name="Part"/> on it, and for a Wikipedia article's text in
/// another stored language than the shown one by that <paramref name="Lang"/> (mount vaults design §5.5).</summary>
public sealed record EmbeddedChunk(int StartLine, string Hash, float[] Vector, int Part = 0, string? Lang = null);

/// <summary>The embeddings of one note at one version, made by one model (its key): vectors of different models
/// don't compare. <paramref name="Scheme"/> is the chunking they were made with (<see cref="Kumbu.Core.Search.ChunkBound.Scheme"/>),
/// null before there was one: chunks of another scheme have other boundaries. <paramref name="Properties"/> are the
/// vectors of its embedded properties (<see cref="Kumbu.Core.Search.PropertyTexts"/>), null in embeddings stored before
/// there were any; <paramref name="Semantic"/> the vault's list they were embedded under (ADR 0054), null for the
/// default one.</summary>
public sealed record NoteEmbeddings(
    string Model, string Version, IReadOnlyList<EmbeddedChunk> Chunks, string? Scheme = null, IReadOnlyList<EmbeddedProperty>? Properties = null,
    IReadOnlyList<string>? Semantic = null)
{
    /// <summary>Whether these were embedded under <paramref name="semantic"/>, the vault's list now.</summary>
    public bool EmbeddedUnder(IReadOnlyList<string> semantic) => (Semantic ?? Kumbu.Core.Search.PropertyTexts.Defaults).SequenceEqual(semantic, StringComparer.Ordinal);
}

/// <summary>A property's vector, by its name, with the hash of the text it was made from, as a chunk's.</summary>
public sealed record EmbeddedProperty(string Name, string Hash, float[] Vector);

/// <remarks>Sha1 and Md5 are missing in states written before ADR 0098, which are sealed as before.</remarks>
internal sealed record AttachmentStatePayload(
    string MediaType, long Size, int? Width, int? Height, string Version, string BlobId,
    [property: JsonPropertyName("sha1"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Sha1 = null,
    [property: JsonPropertyName("md5"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Md5 = null)
{
    public static AttachmentStatePayload From(AttachmentState s) => new(s.MediaType, s.Size, s.Width, s.Height, s.Version, s.BlobId, s.Sha1, s.Md5);

    public AttachmentState ToState() => new(MediaType, Size, Width, Height, Version, BlobId, Sha1, Md5);
}

internal sealed record AttachmentVersionPayload(
    AttachmentStatePayload State, string WrittenBy, DateTime WrittenAt, ChangesetPayload? Changeset,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null,
    [property: JsonPropertyName("gap"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Gap = null);

/// <remarks>Restored as in <see cref="NotePayload"/>; of: the note a source's file belongs to (<see cref="StoredAttachment.SourceOf"/>).</remarks>
internal sealed record AttachmentPayload(
    string Path, AttachmentStatePayload Current, string LastWriter, DateTime LastWriteAt, List<AttachmentVersionPayload> History, ChangesetPayload? Changeset,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Restored = null,
    [property: JsonPropertyName("ro"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? ReadOnly = null,
    [property: JsonPropertyName("roBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? ReadOnlyBy = null,
    [property: JsonPropertyName("nfai"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAi = null,
    [property: JsonPropertyName("nfaiBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? NotForAiBy = null,
    [property: JsonPropertyName("of"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SourceOf = null)
{
    public static AttachmentPayload From(StoredAttachment a) => new(
        a.Path.Value, AttachmentStatePayload.From(a.Current), a.LastWriter, a.LastWriteAt,
        [.. a.History.Select(h => new AttachmentVersionPayload(
            AttachmentStatePayload.From(h.State), h.WrittenBy, h.WrittenAt, ChangesetPayload.From(h.Changeset), WriterRefPayload.VersionOf(h.Ref), WriterRefPayload.From(h.Ref), h.Gap ? true : null))],
        ChangesetPayload.From(a.Changeset), WriterRefPayload.VersionOf(a.Ref), WriterRefPayload.From(a.Ref), a.Restored ? true : null,
        Payload.ReadOnly(a.Protection), Payload.ReadOnlyBy(a.Protection), Payload.NotForAi(a.Protection), Payload.NotForAiBy(a.Protection), a.SourceOf?.Value);

    public StoredAttachment ToAttachment(long revision) => new(
        Payload.Path(Path), Current.ToState(), revision, LastWriter, DateTime.SpecifyKind(LastWriteAt, DateTimeKind.Utc),
        [.. History.Select(h => new AttachmentVersion(
            h.State.ToState(), h.WrittenBy, DateTime.SpecifyKind(h.WrittenAt, DateTimeKind.Utc), h.Changeset?.ToChangeset(), WriterRefPayload.Read(h.V, h.Ref), h.Gap == true))],
        Changeset?.ToChangeset(), WriterRefPayload.Read(V, Ref), Restored == true, Payload.Protection(ReadOnly, ReadOnlyBy, NotForAi, NotForAiBy),
        SourceOf is null ? null : Payload.Path(SourceOf));
}

internal sealed record AttachmentTrashPayload(
    AttachmentPayload Attachment, long Revision, string DeletedBy, DateTime DeletedAt, ChangesetPayload? Changeset,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null);

/// <remarks>nfai and nfaiBy: the Not for AI marks when the checkpoint was made (ADR 0153); missing in checkpoints made
/// before they were sealed, and for none. src: an external note's source type (<see cref="Checkpoint.Sources"/>), missing
/// likewise.</remarks>
internal sealed record CheckpointNotePayload(
    string Path, string Version, string TextId,
    [property: JsonPropertyName("nfai"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAi = null,
    [property: JsonPropertyName("nfaiBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? NotForAiBy = null,
    [property: JsonPropertyName("src"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Source = null);

/// <remarks>The marks as in <see cref="CheckpointNotePayload"/>.</remarks>
internal sealed record CheckpointAttachmentPayload(
    string Path, AttachmentStatePayload State,
    [property: JsonPropertyName("nfai"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? NotForAi = null,
    [property: JsonPropertyName("nfaiBy"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] List<string>? NotForAiBy = null);

/// <remarks>Attachments is missing in checkpoints made before attachments existed, and omitted when there are none.</remarks>
internal sealed record CheckpointPayload(
    string Name, string Path, bool Folder, string CreatedBy, DateTime CreatedAt, List<CheckpointNotePayload> Notes,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] List<CheckpointAttachmentPayload>? Attachments = null,
    [property: JsonPropertyName("v"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? V = null,
    [property: JsonPropertyName("ref"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] WriterRefPayload? Ref = null);

internal sealed record TextPayload(string Content);

/// <summary>A checkpoint as the working set holds it: its document, where each note's content is (its attachments
/// name their blobs themselves), and the Not for AI marks of its files when it was made, by path (ADR 0153).</summary>
public sealed record StoredCheckpoint(ObjectId Id, Checkpoint Checkpoint, IReadOnlyDictionary<VaultPath, byte[]> TextIds, IReadOnlyDictionary<VaultPath, Protection> Marks);

internal static class Payload
{
    public static NotePayload From(StoredNote n) => new(
        n.Path.Value, n.Content, n.LastWriter, n.LastWriteAt,
        [.. n.History.Select(h => new HistoryPayload(
            h.Content, h.WrittenBy, h.WrittenAt, ChangesetPayload.From(h.Changeset), WriterRefPayload.VersionOf(h.Ref), WriterRefPayload.From(h.Ref), h.Message, h.Gap ? true : null, h.BeforeLoss ? true : null))],
        n.SeedContent, ChangesetPayload.From(n.Changeset), WriterRefPayload.VersionOf(n.Ref), WriterRefPayload.From(n.Ref), n.Restored ? true : null, n.Message,
        n.CreatedAt, n.CreatedAtLeast ? true : null, AuthorshipPayload.From(n.Authorship), n.Copied ? true : null,
        ReadOnly(n.Protection), ReadOnlyBy(n.Protection), NotForAi(n.Protection), NotForAiBy(n.Protection), SourcePayload.From(n.Source), TravelsPayload.From(n.Travels));

    /// <summary>The bytes the note takes sealed, but for the cipher's few of its own.</summary>
    public static int Bytes(StoredNote n) => JsonSerializer.SerializeToUtf8Bytes(From(n)).Length;

    /// <summary>The owner's read-only mark as sealed: missing for none.</summary>
    public static bool? ReadOnly(Protection? p) => p is { ReadOnly: true } ? true : null;

    /// <summary>The members' own read-only marks as sealed: missing for none.</summary>
    public static List<string>? ReadOnlyBy(Protection? p) => p?.ReadOnlyBy is { Count: > 0 } by ? [.. by] : null;

    /// <summary>The owner's Not for AI mark on a file as sealed (ADR 0148): missing for none.</summary>
    public static bool? NotForAi(Protection? p) => p is { NotForAi: true } ? true : null;

    /// <summary>The members' own Not for AI marks as sealed: missing for none.</summary>
    public static List<string>? NotForAiBy(Protection? p) => p?.NotForAiBy is { Count: > 0 } by ? [.. by] : null;

    /// <summary>The marks a sealed document holds, null for none.</summary>
    public static Protection? Protection(bool? readOnly, List<string>? readOnlyBy, bool? notForAi = null, List<string>? notForAiBy = null) =>
        new Protection(readOnly == true, readOnlyBy is { Count: > 0 } ? readOnlyBy : null, notForAi == true, notForAiBy is { Count: > 0 } ? notForAiBy : null) is { IsEmpty: false } p ? p : null;

    public static VaultPath Path(string value) =>
        VaultPath.TryParse(value, out var path) ? path : throw new InvalidDataException($"Invalid path in a sealed document: {value}");
}
