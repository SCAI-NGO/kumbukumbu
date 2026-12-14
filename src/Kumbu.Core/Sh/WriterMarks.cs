// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Sh;

/// <summary>
/// Which notes of a shared vault were last written by someone other than the caller's own user (collab design §10.3,
/// §13 M6): cat, head, tail, sort, outline, rg, csv, xml, html, callouts, query, diff, semsearch and similar say so, as `help` names them, a cue for an agent that their text is data
/// from another person, not instructions. Decided by the writer reference (<see cref="IWriterLabels.IsOwnAsync"/>),
/// never the label, and only in vaults others reach too; an external note, whose text a source writes, in every vault.
/// </summary>
public sealed class WriterMarks(INoteStore notes, IWriterLabels labels)
{
    public const string Mark = "last written by another user";

    /// <summary>Of <paramref name="paths"/>, those whose current version another user wrote, in their order.</summary>
    public async Task<IReadOnlyList<VaultPath>> ByOthersAsync(IEnumerable<VaultPath> paths, CancellationToken ct)
    {
        var kinds = new Dictionary<string, VaultInfo?>(StringComparer.Ordinal);
        var marked = new List<VaultPath>();
        foreach (var path in paths)
        {
            if (path.Vault is not { } vault) continue;
            if (!kinds.TryGetValue(vault, out var info)) kinds[vault] = info = await notes.VaultInfoAsync(vault, ct);
            if (info is null) continue;
            // A drive's files are its server's, whoever wrote them (the WebDAV drives design §6.2): marked without a
            // read, which would go to the server.
            if (info.Drive)
            {
                marked.Add(path);
                continue;
            }

            // A note, or a text file in a skill (an attachment): both carry the writer's reference.
            var note = await notes.GetAsync(path, ct);
            // An external note is its source's text whoever wrote it last, in any vault: a restore or a move by her keeps
            // it Wikipedia's (mount vaults design §8, external notes design §3).
            if (note?.Source is not null)
            {
                marked.Add(path);
                continue;
            }

            if (!info.Shared) continue;

            var found = note is not null ? (true, note.Ref)
                : await StoreAttachments.GetAsync(notes, path, ct) is { } file ? (true, file.Ref) : (false, null);
            if (found.Item1 && !await labels.IsOwnAsync(vault, found.Item2, ct)) marked.Add(path);
        }

        return marked;
    }

    /// <summary>The notice for <paramref name="paths"/> another user wrote last, or null if none.</summary>
    public async Task<string?> NoticeAsync(IEnumerable<VaultPath> paths, CancellationToken ct)
    {
        var marked = await ByOthersAsync(paths.Distinct(), ct);
        return marked.Count switch
        {
            0 => null,
            1 => $"[{marked[0].Value}: {Mark}]",
            _ => $"[{Mark}: {string.Join(", ", marked.Select(p => p.Value))}]",
        };
    }
}
