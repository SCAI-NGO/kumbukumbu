// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Publishing;

/// <summary>
/// Copies that follow their notes (ADR 0101): the owner turns it on per publication, and the server updates the copy
/// once its notes have been quiet for a while (<see cref="PublicationFollower"/>). An automatic update goes the way of
/// Update copy, with one difference: it takes only the notes the copy holds. When the walk would take others, or leave
/// some behind, nothing goes out until the owner looks at the list and updates by hand ("what was seen is what goes").
/// </summary>
internal sealed partial class Publications
{
    /// <summary>Raised when a copy starts to follow its notes, with the vault and the publication's id.</summary>
    public event Action<UnlockedVault, string>? Following;

    /// <summary>
    /// Turns following on or off for the publication of <paramref name="note"/>. On is a standing permission to update,
    /// so it takes what Update copy takes: the owner, the right to publish, publishing switched on. Off, like Unpublish,
    /// only reduces what goes out, and works while publishing is switched off.
    /// </summary>
    public async Task SetAutoAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, bool auto, string baseUrl, CancellationToken ct)
    {
        Check(access, publishing: auto);
        var stored = access.ToVault(note);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            var entry = Find(record, stored) ?? throw (await notes.GetAsync(note, ct) is null ? NoSuchNote(note) : NotPublished(note));
            if ((entry.Auto == true) == auto) return;
            var changed = entry with { Auto = auto ? true : null, Origin = auto ? OriginOf(baseUrl) : null };
            var next = record with { Publications = [.. record.Publications.Select(p => p.Id == entry.Id ? changed : p)] };
            if (!await WriteAsync(access, attempt, session => store.WriteAsync(session, access.Vault, doc, next, ct), ct)) continue;
            if (auto) Following?.Invoke(access.Vault, entry.Id);
            return;
        }
    }

    /// <summary>The ids of the vault's following publications that hold any of <paramref name="paths"/> (as the vault
    /// stores them): their start note, a note of their bundle or a file they embed. All of them without paths.</summary>
    public async Task<IReadOnlyList<string>> FollowingAsync(UnlockedVault vault, IReadOnlySet<string>? paths, CancellationToken ct)
    {
        var record = (await store.ReadAsync(null, vault, ct)).Record;
        return [.. record.Publications
            .Where(p => p.Kind is null && p.Auto == true)
            .Where(p => paths is null || paths.Contains(p.Note) || (p.Members ?? []).Any(m => paths.Contains(m.Note)) || p.Files.Any(f => paths.Contains(f.Path)))
            .Select(p => p.Id)];
    }

    /// <summary>
    /// Updates the publication <paramref name="id"/> of the open <paramref name="vault"/> if it still follows its notes
    /// and its copy is older than them; as its last publisher, by the owner's right. A walk that now takes other notes
    /// publishes nothing (<see cref="BundleChangedException"/>), and the copy waits for the owner. Returns whether a new
    /// copy went out.
    /// </summary>
    public async Task<bool> UpdateFollowingAsync(UnlockedVault vault, string id, CancellationToken ct)
    {
        if (!Enabled) return false;
        var access = VaultAccess.Owned(vault) with { MayPublish = true };
        var notes = new EncryptedNoteStore(catalog, new OpenVaultCredential(access));
        var record = (await store.ReadAsync(null, vault, ct)).Record;
        if (record.Publications.FirstOrDefault(p => p.Id == id) is not { Kind: null, Auto: true } entry) return false;
        var state = await StateOfAsync(access, notes, entry, null, ct);
        if (state.Older != true) return false;
        var start = access.ToCaller(Parse(entry.Note));
        if (await notes.GetAsync(start, ct) is null) return false;
        var baseUrl = options.Value.PublicUrl is { Length: > 0 } url ? url.TrimEnd('/') : entry.Origin;
        if (baseUrl is null) return false;
        var byRef = WriterRefPayload.Read(WriterRefPayload.Version, entry.ByRef);
        List<string> expected = [start.Value, .. (entry.Members ?? []).Select(m => access.ToCaller(Parse(m.Note)).Value)];
        await UpdateAsync(access, notes, start, entry.By, byRef, baseUrl, ct, expected: expected, auto: true);
        return true;
    }

    private static string OriginOf(string baseUrl) => new Uri(baseUrl).GetLeftPart(UriPartial.Authority);

    /// <summary>The server's own way into a vault that is open already: the owner's access to it, nothing more.</summary>
    private sealed class OpenVaultCredential(VaultAccess access) : ICredential
    {
        public Task<IReadOnlyList<VaultAccess>> OpenAsync(VaultCatalog catalog, CancellationToken ct) => Task.FromResult<IReadOnlyList<VaultAccess>>([access]);

        public Task<int> CountLockedAsync(VaultCatalog catalog, CancellationToken ct) => Task.FromResult(0);
    }
}
