// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Auth;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using MongoDB.Driver;

namespace Kumbu.Server.Zotero;

/// <summary>
/// The private parts of Zotero items (Zotero items design §6, ADR 0194): annotations and notes tagged <c>private</c> never
/// stay in a vault that isn't hers alone. The moment it stops being so (an invitation, a WebDAV share, another person's key
/// or connection given it, a copy into it while it is shared) every Zotero note of the vault is composed afresh from its
/// stored source with the private parts left out, and they leave the source too, which keeps only their keys
/// (<see cref="ZoteroBlock.PrivateKeys"/>) so that a later update leaves them out as well; no key is used and nothing is
/// asked of Zotero. The history of each changed note goes with them (<see cref="EncryptedNoteStore.ReplaceSourceStatesAsync"/>).
/// Undoing the share brings nothing back: the next update by their person, in a vault hers alone again, does.
/// </summary>
public sealed class PrivateStrip(EncryptedNoteStore notes, RequestCaller caller, IMongoDatabase db, TimeProvider time)
{
    /// <summary>The message of the source's write that strips a note.</summary>
    public const string Message = "Private annotations and notes removed: the vault is shared";

    /// <summary>Whether anyone but its owner reaches the vault, or may soon (Zotero items design §6): a membership neither
    /// revoked nor left (an open invitation counts: the invitee will read it), a WebDAV share (whoever holds its password
    /// reads the vault), or an API key or connection of another person, which a member's is. Her own keys and connections
    /// don't count: they are her agents.</summary>
    public static async Task<bool> SharedAsync(IMongoDatabase db, string vaultId, CancellationToken ct)
    {
        var memberships = db.GetCollection<MembershipDocument>(Memberships.CollectionName);
        if (await memberships.Find(m => m.Vault == vaultId && m.Status != MembershipStatus.Revoked && m.Status != MembershipStatus.Left).AnyAsync(ct)) return true;
        var slots = db.GetCollection<SlotDocument>("slots");
        return await slots.Find(s => s.Vault == vaultId
            && (s.Kind == SlotDocument.Dav || ((s.Kind == SlotDocument.ApiKey || s.Kind == SlotDocument.Connection) && s.GrantedVia != null))).AnyAsync(ct);
    }

    /// <summary>The source without the private parts' text: every annotation and note whose key a block lists as private,
    /// or whose own tags say so, leaves the blocks and the home item's children; the blocks' private keys are kept, with
    /// any tagged child added.</summary>
    public static ZoteroSource Strip(ZoteroSource source)
    {
        var keys = source.Blocks.SelectMany(b => b.PrivateKeys.Concat(b.Annotations.Concat(b.Notes).Where(ZoteroItems.Tagged).Select(c => c.Key)))
            .ToHashSet(StringComparer.Ordinal);
        bool Private(ZoteroChild c) => c.ItemType is "annotation" or "note" && (keys.Contains(c.Key) || ZoteroItems.Tagged(c));
        return source with
        {
            Blocks =
            [
                .. source.Blocks.Select(b => b with
                {
                    Annotations = [.. b.Annotations.Where(c => !Private(c))],
                    Notes = [.. b.Notes.Where(c => !Private(c))],
                    PrivateKeys = [.. b.PrivateKeys.Union(b.Annotations.Concat(b.Notes).Where(Private).Select(c => c.Key), StringComparer.Ordinal)],
                }),
            ],
            HomeItem = source.HomeItem with { Children = [.. source.HomeItem.Children.Where(c => !Private(c))] },
        };
    }

    /// <summary>Strips every Zotero note of <paramref name="vault"/>, in its trash and checkpoints too, and drops their
    /// history: called before an invitation, a share or a grant is committed, and again after it, so that an update in
    /// flight that read the vault as hers alone can't put the private parts back meanwhile.</summary>
    public Task StripVaultAsync(VaultAccess vault, CancellationToken ct) => StripAsync(vault, history: true, ct);

    /// <summary><see cref="StripVaultAsync"/> for the vaults among <paramref name="vaultIds"/> the caller has open;
    /// <paramref name="membersOnly"/>: only those she is a member of (another person's key or connection given the vault).
    /// A vault read-only for everyone (its owner deactivated, or closing) is shared already, so stripped already, and
    /// takes no write.</summary>
    public async Task StripVaultsAsync(IEnumerable<string> vaultIds, bool membersOnly, CancellationToken ct)
    {
        var ids = vaultIds.ToHashSet(StringComparer.Ordinal);
        foreach (var vault in (await caller.OpenVaultsAsync(ct)).Where(v => ids.Contains(v.Id) && v.ReadOnlyCode is null && (!membersOnly || v.Membership is not null)))
        {
            await StripVaultAsync(vault, ct);
        }
    }

    /// <summary>After a copy, a move or a restore into the vault: if it is shared, what came in with private parts is
    /// stripped (history and all). Notes already without them are left as they are.</summary>
    public async Task StripIfSharedAsync(string vaultId, CancellationToken ct)
    {
        if ((await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Id == vaultId) is not { } vault || !await SharedAsync(db, vaultId, ct)) return;
        await StripAsync(vault, history: false, ct);
    }

    /// <summary>How many Zotero notes of the vault hold private parts now, which sharing it would strip.</summary>
    public async Task<int> PrivateCountAsync(VaultAccess vault, CancellationToken ct)
    {
        var root = VaultPath.Root.Child(vault.Name);
        var count = 0;
        foreach (var path in await notes.ListNotesUnderAsync(root, ct))
        {
            if (await notes.GetAsync(path, ct) is { Source.Zotero: { } work } && !Same(Strip(work), work)) count++;
        }

        return count;
    }

    private Task StripAsync(VaultAccess vault, bool history, CancellationToken ct) =>
        ZoteroItems.LockedAsync(vault, () => notes.ReplaceSourceStatesAsync(
            VaultPath.Root.Child(vault.Name), NoteSources.Zotero, n => Stripped(n, history), Message, time.GetUtcNow().UtcDateTime, ct), ct);

    /// <summary>The note composed for a shared vault from its stripped source, its PDF linked where it is; null when that
    /// changes nothing and, with <paramref name="history"/>, it has no history to drop either.</summary>
    private static StoredNote? Stripped(StoredNote note, bool history)
    {
        if (note.Source?.Zotero is not { } work) return null;
        var linked = ZoteroPaths.At(Strip(work), note.Path);
        var content = ZoteroNote.Compose(linked, shared: true);
        if (content == note.Content && Same(linked, work) && (!history || note.History.Count == 0)) return null;
        return note with { Content = content, Source = note.Source with { Zotero = linked } };
    }

    private static bool Same(ZoteroSource a, ZoteroSource b) => JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);
}
