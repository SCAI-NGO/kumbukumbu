// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Text.Json;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Api;
using Microsoft.AspNetCore.Http;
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
public sealed class PrivateStrip(EncryptedNoteStore notes, RequestCaller caller, Proposals.Proposals proposals, TimeProvider time)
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

    /// <summary>How often a strip that lost a race (a note moved, a proposal changed meanwhile) is tried before the grant
    /// it precedes is refused.</summary>
    private const int Attempts = 3;

    /// <summary>For tests, by the vault's id: called when a copy of a Zotero item into that vault has asked whether it is
    /// shared, before the copy is written; a test shares the vault there. Keyed by vault, so a hook of one test never runs
    /// for another's vault in a parallel run.</summary>
    internal static readonly ConcurrentDictionary<string, Func<Task>> CopyAsked = new(StringComparer.Ordinal);

    /// <summary>For tests, by the vault's id: called with each note of that vault as its strip is worked out, before the
    /// write; a test makes a race there.</summary>
    internal static readonly ConcurrentDictionary<string, Action<StoredNote>> Computing = new(StringComparer.Ordinal);

    /// <summary>
    /// Strips every Zotero note of <paramref name="vault"/>, in its trash and checkpoints too, drops their history, and drops
    /// the notes of open proposals that carry a Zotero source: called before an invitation, a share or a grant is
    /// committed, and again after it. Under the Zotero items' write lock of the vault, so an add or update waits, and reads
    /// whether the vault is shared once it holds the lock. Fails closed: a strip that keeps losing its race throws
    /// (a 409), and the grant it precedes is not made.
    /// </summary>
    public async Task StripVaultAsync(VaultAccess vault, CancellationToken ct)
    {
        var done = await ZoteroItems.LockedAsync(vault, async () =>
        {
            for (var attempt = 0; attempt < Attempts; attempt++)
            {
                if (await notes.ReplaceSourceStatesAsync(VaultPath.Root.Child(vault.Name), NoteSources.Zotero, n => Stripped(vault.Id, n), Message, time.GetUtcNow().UtcDateTime, ct) is not null
                    && await proposals.DropSourceNotesAsync(vault.Vault, NoteSources.Zotero, ct))
                {
                    return true;
                }
            }

            return false;
        }, ct);
        if (!done) throw new ApiException(StatusCodes.Status409Conflict, FailedSentence(vault.Name), code: FailedCode);
    }

    /// <summary>The code of the 409 a strip that couldn't finish answers.</summary>
    public const string FailedCode = "private-strip-failed";

    /// <summary>For tests, by the vault's id: called after a grant of that vault is committed, before its strip; a test
    /// writes there, as a racing update would.</summary>
    internal static readonly ConcurrentDictionary<string, Func<Task>> Granted = new(StringComparer.Ordinal);

    /// <summary>The strip after a grant's commit (<see cref="StripVaultsAsync"/>), which takes what an add or update wrote
    /// meanwhile. If it can't finish, <paramref name="undo"/> takes the grant back before the 409 is answered, so that its
    /// "nothing was shared" holds.</summary>
    public async Task StripAfterGrantAsync(IEnumerable<string> vaultIds, bool membersOnly, Func<Task> undo, CancellationToken ct)
    {
        try
        {
            var ids = vaultIds.ToList();
            foreach (var id in ids)
            {
                if (Granted.TryGetValue(id, out var granted)) await granted();
            }

            await StripVaultsAsync(ids, membersOnly, ct);
        }
        catch (ApiException e) when (e.Code == FailedCode)
        {
            await undo();
            throw;
        }
    }

    public static string FailedSentence(string vault) =>
        $"The annotations and notes tagged private in Zotero couldn't be removed from {vault} just now, so nothing was shared; try again.";

    /// <summary><see cref="StripVaultAsync"/> for the vaults among <paramref name="vaultIds"/> the caller has open;
    /// <paramref name="membersOnly"/>: only those she is a member of (another person's key or connection given the vault).
    /// A vault its owner marked read-only is stripped too (the source's strip passes the mark); one read-only for everyone
    /// for another reason (its owner deactivated, or closing) can't be written, and is shared, so stripped, already.</summary>
    public async Task StripVaultsAsync(IEnumerable<string> vaultIds, bool membersOnly, CancellationToken ct)
    {
        var ids = vaultIds.ToHashSet(StringComparer.Ordinal);
        foreach (var vault in (await caller.OpenVaultsAsync(ct)).Where(v => ids.Contains(v.Id) && (v.ReadOnlyCode is null || v.ReadOnlyCode == Refusals.Protected) && (!membersOnly || v.Membership is not null)))
        {
            await StripVaultAsync(vault, ct);
        }
    }

    /// <summary>The copy of a Zotero item into a shared vault (<see cref="EncryptedNoteStore.TryCommitAsync"/>): its text
    /// composed from the origin's <paramref name="source"/> without the private parts, and that source stripped, its PDF
    /// linked where the copy lies.</summary>
    internal static (StoredNote Copy, NoteSource Source) CopyStripped(StoredNote copy, NoteSource source)
    {
        var linked = ZoteroPaths.At(Strip(source.Zotero!), copy.Path);
        var stripped = source with { Zotero = linked };
        return (copy with { Content = ZoteroNote.Compose(linked, shared: true), Source = stripped }, stripped);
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

    /// <summary>The note composed for a shared vault from its stripped source, its PDF linked where it is; null when that
    /// changes nothing and it has no history to drop either (history from before can hold a private part Zotero no longer
    /// has).</summary>
    private static StoredNote? Stripped(string vaultId, StoredNote note)
    {
        if (note.Source?.Zotero is not { } work) return null;
        if (Computing.TryGetValue(vaultId, out var computing)) computing(note);
        var linked = ZoteroPaths.At(Strip(work), note.Path);
        var content = ZoteroNote.Compose(linked, shared: true);
        if (content == note.Content && Same(linked, work) && note.History.Count == 0) return null;
        return note with { Content = content, Source = note.Source with { Zotero = linked } };
    }

    private static bool Same(ZoteroSource a, ZoteroSource b) => JsonSerializer.Serialize(a) == JsonSerializer.Serialize(b);
}
