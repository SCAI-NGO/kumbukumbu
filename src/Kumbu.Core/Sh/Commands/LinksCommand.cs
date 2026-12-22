// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Sh.Commands;

public sealed class LinksCommand(INoteReader notes) : ICommand
{
    public string Name => "links";

    public string Usage => "links [--version V] <path>[#section]";

    public string Summary => "the links of a note (wikilinks and Markdown links) and where they lead; of a directory: the broken ones";

    public string Help => """
        links [--version V] <path>[#section]
          List the [[wikilinks]], ![[embeds]], Markdown links [text](target) and images ![alt](target)
          of a note (or of one section), one per line: line, the link as written, and where it leads: a note's or an
          attachment's path, 'not found', 'ambiguous' with the candidates, 'attachment (not a note)' for
          other files, or 'this note' for [[#Heading]]. A link to a block ([[plan#^id]]) leads to the note and
          its block: 'not found: no block ^id in …' when the note has no such block.
          Links in code don't count. --version V lists the links of an earlier version, resolved
          against the notes as they are now.
          A link resolves within its vault, ignoring case: the note whose path ends with the link
          ([[kumbu]] or [[projects/kumbu]] → /Demo/projects/kumbu.md); if several match, the one in the
          linking note's folder; './' and '../' are relative to it. An attachment is named with its
          extension: ![[shot.png]], [[report.pdf]]. If no note or attachment has the name, a note
          whose front matter lists it under aliases (aliases: [Kumbu, K²]) is the target, marked
          ' (alias)'; several such notes make the link ambiguous.
          A Markdown link target may be '/Folder/Note.md' (the path inside the vault, without the
          vault's name: /Demo/projects/plan.md is '/projects/plan.md'), './note.md', '../note.md' or
          a bare name; spaces as %20 or the target in <...>. A path without a leading '/' is matched
          like a wikilink (relative to the note's folder, then from the vault root, then the end of
          a path). External URLs, images too, are ignored and never fetched. New links are best
          written as [text](/Folder/Note.md).
          A note in another vault is linked by its web address, https://…/n/<vault id>/<path>, the
          link 'cat' prints below a note: [Plan](https://…/n/…/plan.md). It is listed when you can
          open that vault, and leads to the note for 30 days after a move, '(moved from …)'.
        links <directory>
          Check every note below a directory (or a whole vault) and list only the links that lead
          nowhere or are ambiguous, as path:line: link → problem.

          links /Demo/welcome.md
          links "/Demo/plan.md#Next steps"
          links /Demo
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (!CommandArgs.TryTakeVersion(Name, args, out var version, out var rest, out var versionError)) return versionError!;
        if (CommandArgs.CheckOptions(Name, rest) is { } optionError) return optionError;
        if (rest.Count == 0) return ShellResult.Error("links: missing operand");
        if (rest.Count > 1) return ShellResult.Error($"links: too many arguments{CommandArgs.QuoteHint}");

        var (pathText, fragment) = SectionAddress.Split(rest[0]);
        if (!CommandArgs.TryParsePath(Name, pathText, out var path, out var pathError)) return pathError!;
        if (path.IsRoot) return ShellResult.Error("links: give a vault or a directory, e.g. links /Demo");

        if (await StoreAttachments.GetAsync(notes, path, ct) is not null)
        {
            return version is null && fragment is null
                ? ShellResult.Ok("(no links: an attachment holds none; 'backlinks' lists the notes that link to it)")
                : ShellResult.Error($"links: {path.Value} is an attachment; it has no versions or sections to read links from");
        }

        var vault = VaultPath.Root.Child(path.Segments[0]);
        var content = await notes.ReadAsync(path, ct);
        if (content is null && fragment is null && await IsFolderAsync(path, ct))
        {
            return version is null
                ? await CheckDirectoryAsync(vault, path, ct)
                : ShellResult.Error("links: --version names a version of one note; a directory has none");
        }

        var note = await CommandArgs.ReadAddressAsync(Name, notes, rest[0], ct, version);
        if (note.IsError) return note;
        // Links resolve by the note's aliases as they are now, also when an earlier version is read.
        var current = content!;
        if (version is not null) content = await notes.ReadVersionAsync(path, version, ct);

        var range = (From: 0, To: int.MaxValue);
        var noteLines = Lines.Split(content!);
        if (fragment is not null && Blocks.TryId(fragment, out var blockId))
        {
            if (Blocks.Find(noteLines, blockId) is { } block) range = (block.Start, block.End);
        }
        else if (fragment is not null && SectionLookup.TryFind(path, content!, fragment, out var match, out _))
        {
            range = (match.Heading.Line, match.Heading.ContentEnd);
        }

        var ownIds = new Lazy<HashSet<string>>(() => BlockIds(noteLines));
        var targetIds = new Dictionary<VaultPath, HashSet<string>?>();
        async Task<IReadOnlyList<string>?> ReadLines(VaultPath target) =>
            await notes.ReadAsync(target, ct) is { } text ? Lines.Split(text) : null;
        var described = new List<(int Line, int Start, string Text)>();
        foreach (var l in (await NoteLinks.OfAsync(notes, path, content!, ct)).Where(l => l.Link.Line >= range.From && l.Link.Line < range.To))
        {
            ct.ThrowIfCancellationRequested();
            var (text, _) = await DescribeAsync(l.Link, l.Resolution, ownIds, targetIds, ReadLines);
            described.Add((l.Link.Line, l.Link.Start, $"{l.Link.Line + 1}: {l.Link.Raw} → {text}"));
        }

        foreach (var l in (await new VaultLinks(notes).OfAsync(content!, ct)).Where(l => l.Link.Line >= range.From && l.Link.Line < range.To))
        {
            described.Add((l.Link.Line, l.Link.Start, $"{l.Link.Line + 1}: {l.Link.Raw} → {Describe(l)}"));
        }

        var tooLong = NoteAliases.TooLong(current);
        return note with
        {
            Output = Lines.Join([.. described.OrderBy(d => d.Line).ThenBy(d => d.Start).Select(d => d.Text)]) is { Length: > 0 } joined ? joined : "(no links)",
            Notice = tooLong switch
            {
                0 => note.Notice,
                1 => "an alias of this note is over 200 characters, so no link finds the note by it; shorten it in the note's properties",
                _ => $"{tooLong} aliases of this note are over 200 characters, so no link finds the note by them; shorten them in the note's properties",
            },
        };
    }

    /// <summary>A folder exists when notes are below it, when it is a vault, or when attachments or a folder marker
    /// are below it (as mkdir keeps an empty one); a path that is none of these stays "No such file or directory".</summary>
    private async Task<bool> IsFolderAsync(VaultPath path, CancellationToken ct) =>
        (await notes.ListNotesUnderAsync(path, ct)).Count > 0
        || (path.Segments.Count == 1 && (await notes.ListVaultsAsync(ct)).Contains(path.Segments[0]))
        || (await StoreAttachments.UnderAsync(notes, path, ct)).Count > 0;

    private async Task<ShellResult> CheckDirectoryAsync(VaultPath vault, VaultPath dir, CancellationToken ct)
    {
        var all = await notes.ReadNotesUnderAsync(vault, ct);
        var resolver = new LinkResolver(
            vault.Segments[0], all.Select(n => n.Path), await StoreAttachments.PathsUnderAsync(notes, vault, ct), NoteAliases.Of(all, ct));
        var prefix = dir.Value + "/";
        var addresses = new VaultLinks(notes);
        var output = new List<string>();
        var targets = all.ToDictionary(n => n.Path, n => (IReadOnlyList<string>?)Lines.Split(n.Content));
        var targetIds = new Dictionary<VaultPath, HashSet<string>?>();
        Task<IReadOnlyList<string>?> KnownLines(VaultPath target) => Task.FromResult(targets.GetValueOrDefault(target));
        foreach (var source in all.Where(n => n.Path.Value.StartsWith(prefix, StringComparison.Ordinal)).OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            var sourceLines = targets[source.Path]!;
            var ownIds = new Lazy<HashSet<string>>(() => BlockIds(sourceLines));
            foreach (var link in NoteLink.Parse(source.Content))
            {
                ct.ThrowIfCancellationRequested();
                var r = resolver.Resolve(source.Path, link);
                var (text, broken) = await DescribeAsync(link, r, ownIds, targetIds, KnownLines);
                if (broken || r.Kind is LinkKind.NotFound or LinkKind.Ambiguous)
                {
                    output.Add($"{source.Path.Value}:{link.Line + 1}: {link.Raw} → {text}");
                }
            }

            foreach (var l in (await addresses.OfAsync(source.Content, ct)).Where(l => l.Resolution.Kind == LinkKind.NotFound))
            {
                output.Add($"{source.Path.Value}:{l.Link.Line + 1}: {l.Link.Raw} → {Describe(l)}");
            }
        }

        return ShellResult.Ok(output.Count > 0 ? Lines.Join(output) : $"(no broken or ambiguous links below {dir.Value})");
    }

    /// <summary>Where a link leads, marked ' (alias)' when it found its note by an alias; <c>Broken</c> when it names
    /// a block its note doesn't have. The block ids of each target note are read once and kept in <paramref name="targetIds"/>
    /// (null for a note that isn't there).</summary>
    private static async Task<(string Text, bool Broken)> DescribeAsync(
        NoteLink link, LinkResolution r, Lazy<HashSet<string>> ownIds,
        Dictionary<VaultPath, HashSet<string>?> targetIds, Func<VaultPath, Task<IReadOnlyList<string>?>> readLines)
    {
        if (link.Subpath.StartsWith('#') && Blocks.TryId(link.Subpath[1..], out var id))
        {
            if (r.Kind == LinkKind.Self)
            {
                return !ownIds.Value.Contains(id) ? ($"not found: no block ^{id} in this note", true) : (Describe(r), false);
            }

            if (r.Kind == LinkKind.Note && r.Target is { } target)
            {
                if (!targetIds.TryGetValue(target, out var ids))
                {
                    ids = await readLines(target) is { } lines ? BlockIds(lines) : null;
                    targetIds[target] = ids;
                }

                if (ids is not null)
                {
                    return !ids.Contains(id)
                        ? ($"not found: no block ^{id} in {target.Value}", true)
                        : ($"{target.Value}#^{id}{AliasMark(r)}", false);
                }
            }
        }

        return (Describe(r) + AliasMark(r), false);
    }

    // The ids of a note's blocks, ignoring case as Blocks.Find does.
    private static HashSet<string> BlockIds(IReadOnlyList<string> lines) =>
        new(Blocks.Parse(lines).Select(b => b.Id), StringComparer.OrdinalIgnoreCase);

    private static string AliasMark(LinkResolution r) => r is { ViaAlias: true, Kind: LinkKind.Note, Target: not null } ? " (alias)" : "";

    /// <summary>Where a web address leads, and the path it names if the note has moved from there or is gone.</summary>
    private static string Describe(ResolvedVaultLink l) => l.Resolution switch
    {
        { Kind: LinkKind.NotFound } => $"not found: {l.Named.Value}",
        { Target: { } target } when target != l.Named => $"{target.Value} (moved from {l.Named.Value})",
        var r => Describe(r),
    };

    internal static string Describe(LinkResolution r) => r.Kind switch
    {
        LinkKind.Note or LinkKind.Attachment when r.Target is not null => r.Target.Value,
        LinkKind.Self => "this note",
        LinkKind.Ambiguous => "ambiguous: " + string.Join(", ", r.Candidates.Select(c => c.Value).Order(TextOrder.Default)),
        LinkKind.Attachment => "attachment (not a note)",
        // A file hidden from the reader by a Not for AI mark (ADR 0148): there, but never named.
        LinkKind.Hidden => "[hidden]",
        _ => "not found",
    };
}
