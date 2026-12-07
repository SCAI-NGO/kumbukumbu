// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Tags;

/// <summary>A line the rename changes, 1-based: as it is and as it becomes; <c>After</c> null where the line goes (a
/// frontmatter list item a merge makes twice). Of a long line only a window around the change is kept, "…" where it is cut.</summary>
public sealed record TagRenameLine(int Line, string Before, string? After);

/// <summary>A note the rename changes, at the version it was read in.</summary>
public sealed record TagRenameNote(string Path, string Version, IReadOnlyList<TagRenameLine> Lines);

/// <summary>A note carrying the tag that the rename leaves as it is, and why: <see cref="Structural"/> (the board's
/// <c>Board.md</c>, below maintain) or <see cref="Frontmatter"/> (its <c>tags</c> written in a way it can't safely rewrite).</summary>
public sealed record TagLeftOut(string Path, string Reason)
{
    public const string Structural = "structural";
    public const string Frontmatter = "frontmatter";
}

/// <summary>A preview: the notes it changes, in path order, how many tags it renames, the notes it leaves out, and the
/// plan token to apply it (null when it changes nothing).</summary>
public sealed record TagRenamePreview(IReadOnlyList<TagRenameNote> Notes, int Total, IReadOnlyList<TagLeftOut> LeftOut, string? Plan);

/// <summary>A previewed rename: the call that made it and the notes, at their versions, it covers.</summary>
public sealed record TagRenamePlan(string Path, string From, string To, IReadOnlyList<(VaultPath Path, string Version)> Notes, DateTime Created);

/// <summary>An applied plan: how many tags were renamed, and the changed notes' new versions.</summary>
public sealed record TagRenameResult(int Renamed, IReadOnlyList<NoteVersion> Versions);

/// <summary>A note's text with a tag renamed: the changed lines, how many tags were renamed, and whether it is
/// <c>Safe</c>, its frontmatter read afterwards as the reader read it before; <c>Content</c> is null when it isn't.</summary>
public sealed record TagRewrite(string? Content, IReadOnlyList<TagRenameLine> Lines, int Count, bool Safe);

/// <summary>
/// Rename tag… (teamwork design §3, ADR 0127): a tag and every tag nested below it renamed in the notes of a vault, a
/// folder or a note, in the text as <see cref="TagReader"/> reads tags and in the frontmatter's <c>tags</c>, ignoring case
/// as Obsidian does and writing the new name as typed. Renaming into a tag that exists is a merge: a frontmatter list keeps
/// it once. As find and replace: a preview with a plan, and an apply that changes exactly those notes at exactly those
/// versions, in one batch under the caller's changeset, or nothing.
/// </summary>
public sealed class TagRenamer(INoteStore store, TimeProvider time, Plans plans, ICaller caller)
{
    private const string Tool = "tags rename";

    /// <summary>The most lines one preview lists, as many as find and replace's matches.</summary>
    public const int MaxLines = 1000;

    /// <summary>How much of a long line a preview keeps on each side of its change.</summary>
    public const int Context = 80;

    private sealed record Call(VaultPath Path, string From, string To);

    public async Task<(TagRenamePreview? Preview, ShellResult? Error)> PreviewAsync(string path, string from, string to, CancellationToken ct)
    {
        var (call, error) = await CheckAsync(path, from, to, ct);
        if (error is not null) return (null, error);
        using var budget = new HeavyCall(ct, HeavyCall.TimeLimit, time);
        try
        {
            return await ScanAsync(call!, budget.Token);
        }
        catch (OperationCanceledException) when (budget.TimedOut)
        {
            return (null, OutOfTime(call!.Path));
        }
    }

    private async Task<(Call? Call, ShellResult? Error)> CheckAsync(string pathText, string fromText, string toText, CancellationToken ct)
    {
        if (!VaultPath.TryParse(pathText, out var path)) return (null, ShellResult.Error($"{Tool}: {pathText}: paths must be absolute, e.g. /Work/projects"));
        if (path.IsRoot) return (null, ShellResult.Error($"{Tool}: works within one vault; give a vault, a folder or a note, e.g. /Work"));
        if (TagMatch.Normalise(fromText) is not { } from) return (null, NoTag(fromText));
        if (TagMatch.Normalise(toText) is not { } to) return (null, NoTag(toText));
        if (from == to) return (null, ShellResult.Error($"{Tool}: #{from} is already called that; nothing to do"));
        // The caller's rights are those of the vaults the store opened for her: opened before they are asked.
        await store.ListVaultsAsync(ct);
        if (caller.Refuse(Tool, path) is { } refused) return (null, refused);
        return (new Call(path, from, to), null);
    }

    private static ShellResult NoTag(string text) =>
        ShellResult.Error($"{Tool}: '{text}' can't be a tag: a tag is letters, digits, _, - and / without spaces, and not only digits");

    private static ShellResult OutOfTime(VaultPath path) =>
        ShellResult.Error($"{Tool}: the notes below {path.Value} took longer than {HeavyCall.TimeLimit.TotalSeconds} s to read; narrow the path");

    private async Task<(TagRenamePreview? Preview, ShellResult? Error)> ScanAsync(Call call, CancellationToken ct)
    {
        var path = call.Path;
        IReadOnlyList<Note> notes;
        if (await store.ReadAsync(path, ct) is { } content) notes = [new Note(path, content)];
        else
        {
            notes = await store.ReadNotesUnderAsync(path, ct);
            var isVault = path.Segments.Count == 1 && (await store.ListVaultsAsync(ct)).Contains(path.Segments[0]);
            if (notes.Count == 0 && !isVault)
            {
                return (null, await store.IsDamagedAsync(path, ct)
                    ? ShellResult.Error(Damage.Message(Tool, path))
                    : ShellResult.Error($"{Tool}: {path.Value}: No such file or directory"));
            }
        }

        var found = new List<TagRenameNote>();
        var leftOut = new List<TagLeftOut>();
        var total = 0;
        var lines = 0;
        foreach (var note in notes.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            ct.ThrowIfCancellationRequested();
            if (Rewrite(note.Content, call.From, call.To) is not { } rewrite) continue;
            // The board's Board.md is the vault's structure: below maintain it is named, not refused as a whole.
            if (caller.Refuse(Tool, note.Path) is not null) leftOut.Add(new TagLeftOut(note.Path.Value, TagLeftOut.Structural));
            else if (!rewrite.Safe) leftOut.Add(new TagLeftOut(note.Path.Value, TagLeftOut.Frontmatter));
            else
            {
                found.Add(new TagRenameNote(note.Path.Value, VersionToken.Of(note.Content), rewrite.Lines));
                total += rewrite.Count;
                lines += rewrite.Lines.Count;
            }
        }

        if (lines > MaxLines) return (null, ShellResult.Error($"{Tool}: {lines} lines in {found.Count} notes, too many for one preview; narrow the path"));
        if (found.Count == 0) return (new TagRenamePreview([], 0, leftOut, null), null);

        var versions = found.Select(n => (VaultPath.TryParse(n.Path, out var p) ? p : throw new InvalidOperationException(n.Path), n.Version)).ToList();
        var token = VersionToken.Of(string.Join('\n', [Tool, path.Value, call.From, call.To, .. versions.Select(v => $"{v.Item1.Value} {v.Version}")]));
        var now = time.GetUtcNow().UtcDateTime;
        plans.Add(token, new TagRenamePlan(path.Value, call.From, call.To, versions, now), now);
        return (new TagRenamePreview(found, total, leftOut, token), null);
    }

    /// <summary>
    /// Applies a plan: the same call as its preview, each note rewritten again from its current content. Changed names
    /// the notes that changed since the preview, when that stopped the apply.
    /// </summary>
    public async Task<(TagRenameResult? Result, ShellResult? Error, IReadOnlyList<string> Changed)> ApplyAsync(
        string path, string from, string to, string plan, CancellationToken ct)
    {
        var (call, error) = await CheckAsync(path, from, to, ct);
        if (error is not null) return (null, error, []);
        var vault = call!.Path.Segments[0];
        var writer = caller.WriterIn(vault);
        var reference = caller.ReferenceIn(vault);
        var now = time.GetUtcNow().UtcDateTime;
        if (plans.Take<TagRenamePlan>(plan, now) is not { } taken) return (null, ShellResult.Error(plans.Unavailable(Tool, plan, now)), []);
        if (taken.Path != call.Path.Value || taken.From != call.From || taken.To != call.To)
        {
            plans.Return(plan, taken, taken.Created);
            return (null, ShellResult.Error($"{Tool}: this plan was made for another path, from or to; make the same call as the preview"), []);
        }

        foreach (var (notePath, _) in taken.Notes)
        {
            if (caller.Refuse(Tool, notePath) is { } refused) return (null, refused, []);
        }

        var batch = new NoteBatch();
        var changeset = await Changeset.ForAsync(store, vault, reference, writer, caller.ChangesetIdle, now, ct);
        var changed = new List<string>();
        var total = 0;
        foreach (var (notePath, version) in taken.Notes)
        {
            ct.ThrowIfCancellationRequested();
            var current = await store.GetAsync(notePath, ct);
            if (current is null || current.Version != version)
            {
                changed.Add(notePath.Value);
                continue;
            }

            if (Rewrite(current.Content, call.From, call.To) is not { Content: { } content } rewrite) continue;
            if (Encoding.UTF8.GetByteCount(content) > NoteWriter.MaxBytes)
            {
                var tooLarge = $"{notePath.Value} would be larger than {NoteWriter.MaxBytes} bytes (1 MiB)";
                plans.Failed(plan, tooLarge, now);
                return (null, ShellResult.Error($"{Tool}: nothing was renamed: {tooLarge}"), []);
            }

            total += rewrite.Count;
            batch.Replaces.Add((current, NoteWriter.Next(current, content, Writers.Marked(writer, Tool), reference, now, changeset)));
        }

        if (changed.Count == 0) changed.AddRange((await store.TryCommitAsync(batch, writer, reference, now, ct)).Select(c => c.Value));
        if (changed.Count > 0)
        {
            plans.Failed(plan, $"{string.Join(", ", changed)} changed since the preview", now);
            return (null, ShellResult.Error($"{Tool}: nothing was renamed: {string.Join(", ", changed)} changed since the preview; preview again"), changed);
        }

        var result = new TagRenameResult(total, [.. batch.Replaces.Select(r => new NoteVersion(r.Next.Path.Value, r.Next.Version))]);
        plans.Applied(plan, $"renamed {total} tags in {batch.Replaces.Count} notes", now);
        return (result, null, []);
    }

    /// <summary>A token of the frontmatter's <c>tags</c>: its line and span (with any '#' and trailing '/'), the tag it
    /// reads as, and the span of the quotes around it when it is all a quoted value holds.</summary>
    private sealed record Token(int Line, int Start, int End, string Tag, (int Start, int End)? Quotes);

    private readonly record struct Edit(int Start, int End, string Text);

    /// <summary>
    /// <paramref name="content"/> with <paramref name="from"/> and every tag nested below it renamed to
    /// <paramref name="to"/> (both normalised, as <see cref="TagMatch.Normalise"/> gives them); null when it carries none.
    /// Everything else stays byte for byte, line endings included.
    /// </summary>
    public static TagRewrite? Rewrite(string content, string from, string to)
    {
        // Split on '\n' alone, so each line keeps a '\r' it has and joining them back gives the content.
        var lines = content.Split('\n');
        var end = Outline.FrontmatterEnd(lines);
        var edits = new Dictionary<int, List<Edit>>();
        var gone = new HashSet<int>();
        var count = 0;
        var safe = true;

        if (end > 0 && TagReader.Read(content).Where(u => u.Line < end).Select(u => u.Tag).ToList() is { Count: > 0 } read)
        {
            var tokens = FrontmatterTokens(lines, end);
            if (!tokens.Select(t => t.Tag).SequenceEqual(read, StringComparer.Ordinal)) safe = !read.Any(t => TagMatch.Covers(from, t));
            else count += RenameFrontmatter(lines, tokens, from, to, edits, gone);
        }

        TagReader.FromText(lines, end, (line, start, raw) =>
        {
            var tag = raw.Normalize(NormalizationForm.FormC);
            if (!TagMatch.Covers(from, tag) || to + tag[from.Length..] is var text && text == raw) return;
            Add(edits, line, new Edit(start, start + raw.Length, text));
            count++;
        });

        if (edits.Count == 0 && gone.Count == 0 && safe) return null;
        if (!safe) return new TagRewrite(null, [], count, false);

        var after = (string[])lines.Clone();
        foreach (var (line, list) in edits)
        {
            var text = new StringBuilder(lines[line]);
            foreach (var edit in list.OrderByDescending(e => e.Start)) text.Remove(edit.Start, edit.End - edit.Start).Insert(edit.Start, edit.Text);
            after[line] = text.ToString();
        }

        var rewritten = string.Join('\n', after.Where((_, i) => !gone.Contains(i)));
        if (rewritten == content) return null;
        var changed = edits.Keys.Concat(gone).Distinct().Order()
            .Where(i => gone.Contains(i) || after[i] != lines[i])
            .Select(i => Shown(i, lines[i].TrimEnd('\r'), gone.Contains(i) ? null : after[i].TrimEnd('\r')))
            .ToList();

        // The frontmatter must read afterwards as the rename means it to; if not, the note is left as it is.
        if (end > 0 && edits.Keys.Concat(gone).Any(i => i < end))
        {
            var expected = ExpectedFrontmatter(TagReader.Read(content).Where(u => u.Line < end).Select(u => u.Tag), from, to);
            var newEnd = Outline.FrontmatterEnd(Lines.Split(rewritten));
            var reread = TagReader.Read(rewritten).Where(u => u.Line < newEnd).Select(u => u.Tag);
            if (Frontmatter.Read(rewritten).Problem is not null || !reread.SequenceEqual(expected, StringComparer.Ordinal)) return new TagRewrite(null, [], count, false);
        }

        return new TagRewrite(rewritten, changed, count, true);
    }

    private static void Add(Dictionary<int, List<Edit>> edits, int line, Edit edit)
    {
        if (!edits.TryGetValue(line, out var list)) edits[line] = list = [];
        list.Add(edit);
    }

    /// <summary>The frontmatter's tags after the rename: each renamed, and a tag the rename makes twice kept the first time.</summary>
    private static List<string> ExpectedFrontmatter(IEnumerable<string> tags, string from, string to)
    {
        var result = new List<string>();
        var seen = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        foreach (var tag in tags)
        {
            var renamed = TagMatch.Covers(from, tag);
            var final = renamed ? to + tag[from.Length..] : tag;
            if (seen.TryGetValue(final, out var before) && (renamed || before)) continue;
            seen[final] = before || renamed;
            result.Add(final);
        }

        return result;
    }

    /// <summary>Renames the frontmatter's tokens and drops those a merge makes twice; returns how many it renamed.</summary>
    private static int RenameFrontmatter(string[] lines, List<Token> tokens, string from, string to, Dictionary<int, List<Edit>> edits, HashSet<int> gone)
    {
        var count = 0;
        var seen = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        foreach (var token in tokens)
        {
            var renamed = TagMatch.Covers(from, token.Tag);
            var final = renamed ? to + token.Tag[from.Length..] : token.Tag;
            if (seen.TryGetValue(final, out var before) && (renamed || before))
            {
                if (renamed) count++;
                Drop(lines[token.Line], token, edits, gone);
                continue;
            }

            seen[final] = before || renamed;
            if (!renamed) continue;
            var raw = lines[token.Line][token.Start..token.End];
            var text = raw[..(raw.Length - raw.TrimStart('#').Length)] + final + raw[raw.TrimEnd('/').Length..];
            // A plain value YAML would read as something else than text ("null") is quoted, so it stays a tag.
            if (text == raw) continue;
            if (token.Quotes is null && !IsPlainText(text)) text = $"\"{text}\"";
            count++;
            Add(edits, token.Line, new Edit(token.Start, token.End, text));
        }

        return count;
    }

    private static bool IsPlainText(string value) =>
        Frontmatter.Read($"---\nv: {value}\n---\n").Values.GetValueOrDefault("v") is string s && s == value;

    /// <summary>Takes a token out with what separates it from its neighbour: a list item that holds nothing else goes as
    /// a line, else the ", " or space before it, or after it when it comes first.</summary>
    private static void Drop(string line, Token token, Dictionary<int, List<Edit>> edits, HashSet<int> gone)
    {
        var (start, end) = token.Quotes ?? (token.Start, token.End);
        var rest = line[end..].TrimEnd('\r').Trim();
        if (line[..start].Trim() == "-" && (rest.Length == 0 || rest.StartsWith('#')))
        {
            gone.Add(token.Line);
            return;
        }

        var left = start;
        while (left > 0 && line[left - 1] is ' ' or '\t') left--;
        var comma = left > 0 && line[left - 1] == ',';
        var before = line[..left].Trim();
        if (comma || (before.Length > 0 && before != "-" && !before.EndsWith('[') && !before.EndsWith(':')))
        {
            Add(edits, token.Line, new Edit(comma ? left - 1 : left, end, ""));
            return;
        }

        var right = end;
        while (right < line.Length && line[right] is ' ' or '\t') right++;
        if (right < line.Length && line[right] == ',') right++;
        while (right < line.Length && line[right] is ' ' or '\t') right++;
        Add(edits, token.Line, new Edit(start, right, ""));
    }

    /// <summary>
    /// The tags of the frontmatter's <c>tags</c> as they are written: on the key's line and the indented or list lines
    /// after it, read the way <see cref="TagReader"/> splits the values YAML gives it (by ',', ' ' and tab, without '#'
    /// and a trailing '/'). The caller checks them against the reader's, so YAML this doesn't follow is left alone.
    /// </summary>
    private static List<Token> FrontmatterTokens(string[] lines, int end)
    {
        var tokens = new List<Token>();
        var key = -1;
        for (var i = 1; i < end - 1 && key < 0; i++)
        {
            if (TagReader.TagsKeyRegex().Match(lines[i]) is { Success: true } match)
            {
                key = i;
                Scan(lines[i], i, match.Length, tokens);
            }
        }

        for (var i = key + 1; key >= 0 && i < end - 1 && (lines[i].StartsWith(' ') || lines[i].StartsWith('\t') || lines[i].StartsWith('-')); i++) Scan(lines[i], i, 0, tokens);
        return tokens;
    }

    private static void Scan(string line, int index, int from, List<Token> tokens)
    {
        var i = from;
        while (i < line.Length)
        {
            var c = line[i];
            if (c is ' ' or '\t' or ',' or '[' or ']' or '\r') i++;
            else if (c == '-' && (i + 1 == line.Length || line[i + 1] is ' ' or '\t' or '\r')) i++;
            // A '#' after a space starts a YAML comment.
            else if (c == '#' && (i == 0 || line[i - 1] is ' ' or '\t')) return;
            else if (c is '"' or '\'')
            {
                var close = line.IndexOf(c, i + 1);
                if (close < 0) return;
                var before = tokens.Count;
                Parts(line, index, i + 1, close, tokens);
                // The quotes go with a token that is all they hold, when a merge drops it.
                if (tokens.Count == before + 1 && line[(i + 1)..close].Trim() == line[tokens[^1].Start..tokens[^1].End]) tokens[^1] = tokens[^1] with { Quotes = (i, close + 1) };
                i = close + 1;
            }
            else
            {
                var stop = i;
                while (stop < line.Length && line[stop] is not (' ' or '\t' or ',' or '[' or ']' or '\r')) stop++;
                Parts(line, index, i, stop, tokens);
                i = stop;
            }
        }
    }

    private static void Parts(string line, int index, int start, int end, List<Token> tokens)
    {
        var i = start;
        while (i < end)
        {
            while (i < end && line[i] is ' ' or '\t' or ',') i++;
            var stop = i;
            while (stop < end && line[stop] is not (' ' or '\t' or ',')) stop++;
            if (stop == i) break;
            var tag = line[i..stop].TrimStart('#').TrimEnd('/').Normalize(NormalizationForm.FormC);
            if (TagReader.IsTag(tag)) tokens.Add(new Token(index, i, stop, tag, null));
            i = stop;
        }
    }

    /// <summary>A changed line for the preview, 1-based; of a long one a window around the change.</summary>
    private static TagRenameLine Shown(int index, string before, string? after)
    {
        if (after is null || Math.Max(before.Length, after.Length) <= 2 * Context + 40) return new TagRenameLine(index + 1, before, after);
        var prefix = 0;
        while (prefix < before.Length && prefix < after.Length && before[prefix] == after[prefix]) prefix++;
        var suffix = 0;
        while (suffix < before.Length - prefix && suffix < after.Length - prefix && before[^(suffix + 1)] == after[^(suffix + 1)]) suffix++;
        var from = Math.Max(0, prefix - Context);
        if (from > 0 && char.IsLowSurrogate(before[from])) from--;
        var tail = Math.Max(0, suffix - Context);
        if (tail > 0 && char.IsLowSurrogate(before[^tail])) tail--;
        string Cut(string text) => (from > 0 ? "…" : "") + text[from..^tail] + (tail > 0 ? "…" : "");
        return new TagRenameLine(index + 1, Cut(before), Cut(after));
    }
}
