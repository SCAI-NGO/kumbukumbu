// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Notes;

/// <summary>How a find matches: only as a whole word, as a regular expression, regardless of case.</summary>
public sealed record ReplaceOptions(bool Word, bool Regex, bool IgnoreCase);

/// <summary>
/// One match: its line (1-based) and that line's text (the lines it spans, for a match across a line break), its start and
/// end within that text, and what replaces it ("" for a find). Of a long line only a window around the match is kept,
/// up to <see cref="Replacer.Context"/> characters each side, "…" where it is cut.
/// </summary>
public sealed record ReplaceMatch(int Line, string LineText, int Start, int End, string Replacement);

/// <summary>A note with matches, at the version they were found in.</summary>
public sealed record ReplaceNote(string Path, string Version, IReadOnlyList<ReplaceMatch> Matches);

/// <summary>
/// A preview: the notes with matches, in path order, the [[links]] lines (as the tool prints them), the notes named after
/// a literal find, and the plan token to apply it (null for a find without a replacement). <paramref name="Blocked"/>: the
/// notes with matches that are read-only for the caller (ADR 0147), which the plan leaves out.
/// </summary>
public sealed record ReplacePreview(
    IReadOnlyList<ReplaceNote> Notes, int Total, IReadOnlyList<string> LinkWarnings, IReadOnlyList<string> NamedAfter, string? Plan, IReadOnlyList<string>? Blocked = null);

/// <summary>An applied plan: how many matches were replaced, in how many notes, and their new versions; the read-only
/// notes it left out.</summary>
public sealed record ReplaceResult(int Replaced, int Notes, IReadOnlyList<NoteVersion> Versions, IReadOnlyList<string>? Blocked = null);

/// <summary>A previewed replace: the call that made it and the notes, at their versions, it covers, and the read-only
/// notes it leaves out.</summary>
public sealed record ReplacePlan(
    string Path, string OldText, string NewText, bool Word, bool Regex, bool IgnoreCase, IReadOnlyList<(VaultPath Path, string Version)> Notes, DateTime Created,
    IReadOnlyList<string>? Blocked = null);

/// <summary>
/// The <c>replace</c> tool: a text or a regular expression replaced in every note of a folder, a vault or one note. A
/// preview lists every affected note and returns a plan token; the apply, with that token, changes exactly those notes
/// (or the ones given of them) at exactly those versions in one batch, or nothing.
/// </summary>
public sealed class Replacer(INoteStore store, TimeProvider time, Plans plans, ICaller caller)
{
    private const string Tool = "replace";
    private const int ExcerptNotes = 5;
    private const int ExcerptsPerNote = 3;
    private const int ExcerptContext = 30;
    private const int MaxMatches = 1000;

    /// <summary>The longest regular expression: far more than anyone types, and short enough that .NET builds it in
    /// milliseconds; building one is outside its time limit and can't be cancelled.</summary>
    public const int MaxPattern = 1000;

    /// <summary>The longest literal find, and the longest replacement.</summary>
    public const int MaxText = 10_000;

    /// <summary>
    /// How many characters a preview, or an apply, may hold for its matches: each replacement, and the window of its line
    /// a preview shows. Counted before each is made, so <c>$&amp;</c> written many times over a long match is refused
    /// before it is expanded. Some megabytes, against the few kilobytes of a typical vault-wide replace.
    /// </summary>
    public const long MaxHeld = 4_000_000;

    /// <summary>How much of a match's line a preview keeps on each side: a note of one long line would otherwise be
    /// copied whole for each of its matches.</summary>
    public const int Context = 80;

    /// <summary>
    /// The time a pattern may take over one note, all its matches together; each match attempt has the same limit, so a
    /// pattern that backtracks without end stops there.
    /// </summary>
    private static readonly TimeSpan MatchTimeout = TimeSpan.FromMilliseconds(250);

    /// <summary>A checked call: the find and replacement with \n line endings; for a regex, its pattern and .NET replacement.</summary>
    private sealed record Call(VaultPath Path, string Find, string? Replacement, ReplaceOptions Options, Regex? Pattern, string? Template);

    /// <summary>A scan's preview and the plan to keep for it, which is kept only once the preview is answered.</summary>
    private sealed record Scan(ReplacePreview Preview, ReplacePlan? Plan);

    private readonly record struct Span(int Index, int Length, string Replacement);

    public async Task<ShellResult> RunAsync(
        string pathText, string oldText, string newText, bool word, string? plan, CancellationToken ct, string? message = null,
        bool regex = false, bool ignoreCase = false)
    {
        if (!NoteWriter.TryMessage(message, Tool, out message, out var messageError)) return messageError!;
        var options = new ReplaceOptions(word, regex, ignoreCase);
        if (plan is not null)
        {
            var (result, applyError, _) = await ApplyAsync(pathText, oldText, newText, options, plan, null, message, ct);
            return applyError ?? ShellResult.Ok(Summary(result!)) with { Versions = result!.Versions };
        }

        var (call, error) = await CheckAsync(pathText, oldText, newText, options, ct);
        if (error is not null) return error;
        var (scan, read, scanError) = await ScanAsync(call!, ct);
        if (scanError is not null) return scanError;
        var rendered = Render(call!, scan!.Preview, read);
        if (!rendered.IsError) Keep(scan);
        return rendered;
    }

    /// <summary>The matches below a path; with a replacement, also what each becomes and a plan to apply it.</summary>
    public async Task<(ReplacePreview? Preview, ShellResult? Error)> PreviewAsync(
        string path, string find, string? replacement, ReplaceOptions options, CancellationToken ct)
    {
        var (call, error) = await CheckAsync(path, find, replacement, options, ct);
        if (error is not null) return (null, error);
        var (scan, _, scanError) = await ScanAsync(call!, ct);
        if (scan is null) return (null, scanError);
        Keep(scan);
        return (scan.Preview, null);
    }

    private void Keep(Scan scan)
    {
        if (scan.Plan is { } plan) plans.Add(scan.Preview.Plan!, plan, plan.Created);
    }

    private async Task<(Call? Call, ShellResult? Error)> CheckAsync(string pathText, string find, string? replacement, ReplaceOptions options, CancellationToken ct)
    {
        if (SectionAddress.Split(pathText).Fragment is not null) return (null, ShellResult.Error("replace: works on whole notes; to change one section, use edit"));
        if (!VaultPath.TryParse(pathText, out var path)) return (null, ShellResult.Error($"replace: {pathText}: paths must be absolute, e.g. /Work/projects"));
        // A folder may be named like a file (/Work/d.png/), so only an attachment that exists is refused.
        if (await StoreAttachments.GetAsync(store, path, ct) is not null && NoteWriter.NotText(Tool, path, await store.SkillsVaultAsync(ct)) is { } attachment) return (null, attachment);
        // A find without a replacement writes nothing, so it needs no write access; the store already limits what is read.
        if (replacement is not null && caller.Refuse(Tool, path) is { } refused) return (null, refused);
        // A drive holds no notes to replace in here: it says it is read-only, not that the path isn't there.
        if (replacement is not null && await TreeWriter.DriveRefusalAsync(store, Tool, path, path, ct) is { } drive) return (null, drive);
        // A find alone leaves a drive out too, as a search by words does: Kumbu² keeps no text of a drive's files, and
        // reading them live for it is the cost a drive can't pay (the WebDAV drives design §6.3, §6.4).
        if (replacement is null && path.Vault is { } vault && await store.VaultInfoAsync(vault, ct) is { Drive: true })
        {
            return (null, ShellResult.Error($"{Tool}: {Search.SectionSearch.DrivesLeftOut([vault], "a find", "search")}"));
        }

        if (path.IsRoot) return (null, ShellResult.Error("replace: works within one vault; give a vault, a folder or a note, e.g. /Work"));
        find = Normalize(find);
        replacement = replacement is null ? null : Normalize(replacement);
        if (find.Length == 0) return (null, ShellResult.Error("replace: old_text is empty"));
        if (options.Regex && find.Length > MaxPattern) return (null, ShellResult.Error($"replace: old_text is longer than {MaxPattern:N0} characters, the limit for a regular expression"));
        if (find.Length > MaxText) return (null, ShellResult.Error($"replace: old_text is longer than {MaxText:N0} characters"));
        if (replacement?.Length > MaxText) return (null, ShellResult.Error($"replace: new_text is longer than {MaxText:N0} characters"));
        // Only a case-sensitive literal is sure to change nothing; with ignore_case, "über" may become "Über".
        if (!options.Regex && !options.IgnoreCase && find == replacement) return (null, ShellResult.Error("replace: old_text and new_text are the same"));
        if (!options.Regex) return (new Call(path, find, replacement, options, null, null), null);

        Regex pattern;
        var flags = RegexOptions.Multiline | RegexOptions.CultureInvariant | (options.IgnoreCase ? RegexOptions.IgnoreCase : RegexOptions.None);
        try
        {
            // Checked alone first: wrapped in a group, "a)(b" would pass for a pattern.
            pattern = new Regex(find, flags, MatchTimeout);
            if (options.Word) pattern = new Regex($@"(?<![\p{{L}}\p{{Nd}}_])(?:{find})(?![\p{{L}}\p{{Nd}}_])", flags, MatchTimeout);
        }
        catch (ArgumentException e)
        {
            return (null, ShellResult.Error($"replace: \"{find}\" is not a valid regular expression: {e.Message}"));
        }

        string? template = null;
        if (replacement is not null && (template = Template(replacement, pattern, out var templateError)) is null) return (null, templateError);
        return (new Call(path, find, replacement, options, pattern, template), null);
    }

    /// <summary>The scan of all the notes together under a <see cref="HeavyCall"/>'s time limit: each note has its own, but a
    /// vault of many notes would add them up.</summary>
    private async Task<(Scan? Scan, int Read, ShellResult? Error)> ScanAsync(Call call, CancellationToken ct)
    {
        using var budget = new HeavyCall(ct, HeavyCall.TimeLimit, time);
        try
        {
            return await ScanNotesAsync(call, budget.Token);
        }
        catch (OperationCanceledException) when (budget.TimedOut)
        {
            return (null, 0, OutOfTime(call.Path));
        }
    }

    private static ShellResult OutOfTime(VaultPath path) =>
        ShellResult.Error($"replace: the search below {path.Value} ran past its time limit of {HeavyCall.TimeLimit.TotalSeconds} s; narrow the path or simplify the pattern");

    private async Task<(Scan? Scan, int Read, ShellResult? Error)> ScanNotesAsync(Call call, CancellationToken ct)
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
                return (null, 0, await store.IsDamagedAsync(path, ct)
                    ? ShellResult.Error(Damage.Message(Tool, path))
                    : ShellResult.Error($"replace: {path.Value}: No such file or directory"
                        + (await PastedPaths.NoteAsync(store, path.Value, ct) is { } meant ? $" (did you mean {meant}?)" : "")));
            }
        }

        var affected = new List<(Note Note, string Version, List<Span> Spans)>();
        var room = MaxHeld;
        foreach (var note in notes.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            ct.ThrowIfCancellationRequested();
            // Matched with \n line endings, so a regex's $ ends a line of a note written with \r\n too.
            var text = Normalize(note.Content);
            if (!TrySpans(text, call, note.Path, ref room, preview: true, out var spans, out var stopped)) return (null, notes.Count, stopped);
            if (spans.Count > 0) affected.Add((note with { Content = text }, VersionToken.Of(note.Content), spans));
        }

        // A read-only note (ADR 0147) is named and left out: the store would refuse the whole batch for it.
        var blocked = new List<string>();
        if (call.Replacement is not null)
        {
            foreach (var (note, _, _) in affected.ToList())
            {
                if (await store.GetAsync(note.Path, ct) is not { ReadOnly.Any: true }) continue;
                blocked.Add(note.Path.Value);
                affected.RemoveAll(x => x.Note.Path == note.Path);
            }
        }

        if (affected.Count == 0) return (new Scan(new ReplacePreview([], 0, [], [], null, blocked), null), notes.Count, null);
        // A folder's replace may reach a structural file (the board's Board.md) the path itself doesn't name.
        foreach (var (note, _, _) in affected)
        {
            if (call.Replacement is not null && caller.Refuse(Tool, note.Path) is { } refused) return (null, notes.Count, refused);
        }

        var total = affected.Sum(x => x.Spans.Count);
        if (total > MaxMatches) return (null, notes.Count, TooMany(total, affected.Count));

        // A find changes nothing, so it has no links to warn about and no names to change.
        var (named, links) = call.Replacement is null ? ([], []) : await LinkWarningsAsync(call, affected.Select(x => (x.Note, x.Spans)).ToList(), ct);
        string? token = null;
        ReplacePlan? plan = null;
        if (call.Replacement is { } replacement)
        {
            var versions = affected.Select(x => (x.Note.Path, x.Version)).ToList();
            // Options only where set, so a literal replace's token stays what it was.
            string[] flags = call.Options.Regex || call.Options.IgnoreCase ? [$"regex {call.Options.Regex} ignore_case {call.Options.IgnoreCase}"] : [];
            token = VersionToken.Of(string.Join('\n', [path.Value, call.Find, replacement, call.Options.Word.ToString(), .. flags, .. versions.Select(v => $"{v.Path.Value} {v.Version}")]));
            plan = new ReplacePlan(path.Value, call.Find, replacement, call.Options.Word, call.Options.Regex, call.Options.IgnoreCase, versions, time.GetUtcNow().UtcDateTime, blocked);
        }

        var found = affected.Select(x => new ReplaceNote(x.Note.Path.Value, x.Version, MatchesOf(x.Note.Content, x.Spans))).ToList();
        return (new Scan(new ReplacePreview(found, total, links, named, token, blocked), plan), notes.Count, null);
    }

    private static ShellResult Render(Call call, ReplacePreview preview, int read)
    {
        var (path, oldText, word) = (call.Path, call.Find, call.Options.Word);
        if (preview.Notes.Count == 0)
        {
            return ShellResult.Ok(preview.Blocked is { Count: > 0 } none
                ? $"occurrences of \"{oldText}\" only in read-only notes {Where(path, read)}, which stay as they are: {string.Join(", ", none)}"
                : $"no occurrences of \"{oldText}\" {Where(path, read)}");
        }

        var output = new List<string> { $"{Count(preview.Total, "occurrence")} of \"{oldText}\" in {Count(preview.Notes.Count, "note")} {Where(path, read)}, to become \"{call.Replacement}\":" };
        var width = preview.Notes.Max(n => n.Path.Length);
        output.AddRange(preview.Notes.Select(n => $"  {n.Path.PadRight(width)}  {n.Matches.Count}"));
        output.Add("");
        foreach (var note in preview.Notes.Take(ExcerptNotes))
        {
            foreach (var match in note.Matches.Take(ExcerptsPerNote)) output.Add(Excerpt(note.Path, match));
        }

        if (preview.Notes.Count > ExcerptNotes)
        {
            var flags = (call.Options.Regex ? "" : " -F") + (call.Options.IgnoreCase ? " -i" : "") + (word ? " -w" : "");
            output.Add($"… excerpts of the first {ExcerptNotes} notes only; every line: rg -n{flags} {Quote(oldText)} {SectionLookup.Quote(path)}");
        }

        if (preview.NamedAfter.Count > 0)
        {
            output.Add("");
            output.Add($"Named after \"{oldText}\": {string.Join(", ", preview.NamedAfter)}");
            output.Add("Read them before applying: a sentence can depend on the name without containing it. To rename one, mv it first.");
        }

        if (preview.LinkWarnings.Count > 0)
        {
            output.Add("");
            output.AddRange(preview.LinkWarnings);
        }

        if (preview.Blocked is { Count: > 0 } blocked)
        {
            output.Add("");
            output.Add($"blocked, read-only (left as they are): {string.Join(", ", blocked)}");
        }

        output.Add("");
        output.Add($"plan: {preview.Plan}");
        output.Add("To apply, make the same call with plan set to this token. It changes exactly these notes at these versions, or nothing.");

        var text = Lines.Join(output);
        return text.Length > OutputLimit.MaxChars ? TooMany(preview.Total, preview.Notes.Count) : ShellResult.Ok(text);
    }

    private static ShellResult TooMany(int matches, int notes) =>
        ShellResult.Error($"replace: {Count(matches, "match", "matches")} in {Count(notes, "note")}, too many for one preview; narrow the path");

    /// <summary>
    /// The replace changes links too, and is blind to what it doesn't contain. Names the notes named after a literal
    /// find (renaming a project usually means its note too; a pattern names nothing), and the lines on the changed links
    /// that would lead nowhere or be ambiguous afterwards, and those that would lead to another note: moving the note
    /// first rewrites its links, and the replace then leaves them alone.
    /// </summary>
    private async Task<(List<string> Named, List<string> Links)> LinkWarningsAsync(Call call, List<(Note Note, List<Span> Spans)> affected, CancellationToken ct)
    {
        var vault = call.Path.Segments[0];
        var all = await store.ReadNotesUnderAsync(VaultPath.Root.Child(vault), ct);
        var paths = all.Select(n => n.Path).ToList();
        var resolver = new LinkResolver(vault, paths, noteAliases: NoteAliases.Of(all, ct));
        var output = new List<string>();

        var named = call.Options.Regex ? [] : paths
            .Where(p => Matches(p.Name.EndsWith(".md", StringComparison.Ordinal) ? p.Name[..^3] : p.Name, call.Find, word: true, call.Options.IgnoreCase).Count > 0)
            .Select(p => p.Value).Order(StringComparer.Ordinal).ToList();

        var inLinks = 0;
        var broken = new List<string>();
        var elsewhere = new List<string>();
        foreach (var (note, spans) in affected)
        {
            var lineStarts = LineStarts(note.Content);
            foreach (var link in NoteLink.Parse(note.Content))
            {
                var start = lineStarts[link.Line] + link.Start;
                var inside = spans.Where(s => s.Index >= start && s.Index + s.Length <= start + link.Raw.Length).Select(s => s with { Index = s.Index - start }).ToList();
                if (inside.Count == 0) continue;
                inLinks += inside.Count;

                var raw = Replace(link.Raw, inside);
                if (NoteLink.Parse(raw) is not [var changed] || changed.Target == link.Target || changed.Target.Trim().Length == 0) continue;
                var after = resolver.Resolve(note.Path, changed);
                var now = resolver.Resolve(note.Path, link);
                var was = now.Kind == LinkKind.Note ? $"now {now.Target!.Value}" : "now it leads nowhere";
                var where = $"  {note.Path.Value}:{link.Line + 1}: {link.Raw} → {raw}";
                if (after.Kind == LinkKind.NotFound) broken.Add($"{where}: no such note ({was})");
                else if (after.Kind == LinkKind.Ambiguous) broken.Add($"{where}: ambiguous, {string.Join(" or ", after.Candidates.Select(c => c.Value))} ({was})");
                else if (after.Kind == LinkKind.Note && after.Target != now.Target) elsewhere.Add($"{where}: to {after.Target!.Value} ({was})");
            }
        }

        if (inLinks == 0) return (named, output);
        if (broken.Count == 0 && elsewhere.Count == 0)
        {
            output.Add($"{Count(inLinks, "occurrence")} inside [[links]]; each still leads to the same note afterwards.");
            return (named, output);
        }

        output.Add($"{Count(inLinks, "occurrence")} inside [[links]]; after the replace:");
        if (broken.Count > 0)
        {
            output.Add($"{Count(broken.Count, "link")} would lead nowhere or be ambiguous:");
            output.AddRange(broken);
        }

        if (elsewhere.Count > 0)
        {
            output.Add($"{Count(elsewhere.Count, "link")} would lead to another note:");
            output.AddRange(elsewhere);
        }

        output.Add("To rename a note, mv it first: that rewrites its links, and this replace then leaves them alone.");
        return (named, output);
    }

    /// <summary>
    /// Applies a plan: the same call as its preview, each note matched again in its current content. With
    /// <paramref name="notes"/>, only those of the plan's notes change, and only they must be unchanged since the
    /// preview. Changed names the notes that changed since, when that stopped the apply.
    /// </summary>
    public async Task<(ReplaceResult? Result, ShellResult? Error, IReadOnlyList<string> Changed)> ApplyAsync(
        string path, string find, string replacement, ReplaceOptions options, string plan, IReadOnlyList<string>? notes, string? message, CancellationToken ct)
    {
        if (!NoteWriter.TryMessage(message, Tool, out message, out var messageError)) return (null, messageError, []);
        var (call, error) = await CheckAsync(path, find, replacement, options, ct);
        if (error is not null) return (null, error, []);
        var vaultPath = call!.Path;
        var writer = caller.WriterIn(vaultPath.Segments[0]);
        var reference = caller.ReferenceIn(vaultPath.Segments[0]);
        var now = time.GetUtcNow().UtcDateTime;
        var token = plan;
        if (plans.Take<ReplacePlan>(token, now) is not { } taken) return (null, ShellResult.Error(plans.Unavailable(Tool, token, now)), []);

        if (taken.Path != vaultPath.Value || taken.OldText != call.Find || taken.NewText != call.Replacement || taken.Word != options.Word
            || taken.Regex != options.Regex || taken.IgnoreCase != options.IgnoreCase)
        {
            plans.Return(token, taken, taken.Created);
            return (null, ShellResult.Error("replace: this plan was made for a call with another path, old_text, new_text, word, regex or ignore_case; make the same call as the preview"), []);
        }

        var chosen = taken.Notes;
        if (notes is not null)
        {
            var planned = taken.Notes.Select(n => n.Path.Value).ToHashSet(StringComparer.Ordinal);
            if (notes.FirstOrDefault(n => !planned.Contains(n)) is { } stranger)
            {
                plans.Return(token, taken, taken.Created);
                return (null, ShellResult.Error($"replace: {stranger} is not in this plan; give only notes the preview listed"), []);
            }

            if (notes.Count == 0)
            {
                plans.Return(token, taken, taken.Created);
                return (null, ShellResult.Error("replace: give at least one of the plan's notes"), []);
            }

            var given = notes.ToHashSet(StringComparer.Ordinal);
            chosen = [.. taken.Notes.Where(n => given.Contains(n.Path.Value))];
        }

        foreach (var (notePath, _) in chosen)
        {
            if (caller.Refuse(Tool, notePath) is { } refused) return (null, refused, []);
        }

        var batch = new NoteBatch();
        var changeset = await Changeset.ForAsync(store, vaultPath.Segments[0], reference, writer, caller.ChangesetIdle, now, ct);
        var changed = new List<string>();
        var total = 0;
        // Matched again under the preview's time limit; the commit itself is not cut short.
        using var budget = new HeavyCall(ct, HeavyCall.TimeLimit, time);
        var room = MaxHeld;
        foreach (var (notePath, version) in chosen)
        {
            ct.ThrowIfCancellationRequested();
            if (budget.TimedOut)
            {
                plans.Failed(token, "it ran past its time limit", now);
                return (null, OutOfTime(vaultPath), []);
            }

            var current = await store.GetAsync(notePath, ct);
            if (current is null || current.Version != version)
            {
                changed.Add(notePath.Value);
                continue;
            }

            var text = Normalize(current.Content);
            if (!TrySpans(text, call, notePath, ref room, preview: false, out var spans, out var stopped))
            {
                plans.Failed(token, stopped!.Output, now);
                return (null, stopped, []);
            }

            var replaced = Replace(text, spans);
            // A note the replace leaves as it is (ignore_case, "a" for "a") gets no new version.
            if (replaced == text) continue;
            total += spans.Count;
            // Matched with \n; a note written with \r\n keeps its line endings (all of them \r\n, if it mixed both).
            var content = current.Content.Contains("\r\n", StringComparison.Ordinal) ? replaced.Replace("\n", "\r\n", StringComparison.Ordinal) : replaced;
            if (System.Text.Encoding.UTF8.GetByteCount(content) > NoteWriter.MaxBytes)
            {
                var tooLarge = $"{notePath.Value} would be larger than {NoteWriter.MaxBytes} bytes (1 MiB)";
                plans.Failed(token, tooLarge, now);
                return (null, ShellResult.Error($"replace: nothing was replaced: {tooLarge}"), []);
            }

            // Part of the writer's changeset, like any write: a series of replaces keeps the state before them.
            batch.Replaces.Add((current, NoteWriter.Next(current, content, Writers.Marked(writer, Tool), reference, now, changeset, message: message)));
        }

        if (changed.Count == 0)
        {
            var conflicts = await store.TryCommitAsync(batch, writer, reference, now, ct);
            changed.AddRange(conflicts.Select(c => c.Value));
        }

        if (changed.Count > 0)
        {
            plans.Failed(token, $"{string.Join(", ", changed)} changed since the preview", now);
            return (null, ShellResult.Error($"replace: nothing was replaced: {string.Join(", ", changed)} changed since the preview; preview again"), changed);
        }

        var result = new ReplaceResult(total, batch.Replaces.Count, [.. batch.Replaces.Select(r => new NoteVersion(r.Next.Path.Value, r.Next.Version))], taken.Blocked);
        plans.Applied(token, Summary(result), now);
        return (result, null, []);
    }

    private static string Summary(ReplaceResult result) =>
        $"replaced {Count(result.Replaced, "occurrence")} in {Count(result.Notes, "note")}"
        + (result.Blocked is { Count: > 0 } blocked ? $"; left read-only {string.Join(", ", blocked)} as {(blocked.Count == 1 ? "it is" : "they are")}" : "");

    /// <summary>
    /// The call's matches in a note's text; false with an error when the pattern ran out of time, or when the matches
    /// would hold more than the <paramref name="room"/> left of <see cref="MaxHeld"/>, which each match takes from:
    /// its replacement, and in a <paramref name="preview"/> also the window of its line.
    /// </summary>
    private static bool TrySpans(string text, Call call, VaultPath note, ref long room, bool preview, out List<Span> spans, out ShellResult? error)
    {
        error = null;
        spans = [];
        // The most a preview's window holds beside the match: the context on each side and a "…" at each end.
        var window = preview ? 2 * (Context + 1) : 0;
        if (call.Pattern is null)
        {
            var replacement = call.Replacement ?? "";
            foreach (var i in Matches(text, call.Find, call.Options.Word, call.Options.IgnoreCase))
            {
                if ((room -= replacement.Length + (preview ? call.Find.Length + window : 0)) < 0) return TooLarge(call, out spans, out error);
                spans.Add(new Span(i, call.Find.Length, replacement));
            }

            return true;
        }

        var watch = System.Diagnostics.Stopwatch.StartNew();
        try
        {
            for (var m = call.Pattern.Match(text); m.Success; m = m.NextMatch())
            {
                var length = call.Template is null ? 0 : Length(m, call.Template);
                if ((room -= length + (preview ? m.Length + window : 0)) < 0) return TooLarge(call, out spans, out error);
                spans.Add(new Span(m.Index, m.Length, call.Template is null ? "" : m.Result(call.Template)));
                if (watch.Elapsed > MatchTimeout) throw new RegexMatchTimeoutException();
            }

            return true;
        }
        catch (RegexMatchTimeoutException)
        {
            spans = [];
            error = ShellResult.Error($"replace: \"{call.Find}\" ran past its time limit of {MatchTimeout.TotalMilliseconds} ms in {note.Value}; simplify the pattern");
            return false;
        }
    }

    private static bool TooLarge(Call call, out List<Span> spans, out ShellResult? error)
    {
        spans = [];
        error = ShellResult.Error($"replace: the matches below {call.Path.Value} and what replaces them come to more than {MaxHeld / 1_000_000} million characters, too many for one replace; narrow the path or shorten new_text");
        return false;
    }

    /// <summary>How long <paramref name="template"/> (as <see cref="Template"/> writes it) makes a match's replacement,
    /// without making it: $$ and any other character one each, $&amp; the match, ${…} the group.</summary>
    private static long Length(Match match, string template)
    {
        long length = 0;
        for (var i = 0; i < template.Length; i++)
        {
            if (template[i] != '$') length++;
            else if (template[++i] == '$') length++;
            else if (template[i] == '&') length += match.Length;
            else
            {
                var close = template.IndexOf('}', i);
                length += match.Groups[template[(i + 1)..close]].Length;
                i = close;
            }
        }

        return length;
    }

    /// <summary>
    /// A replacement in JavaScript's spelling, as the web app's find bar speaks it, in .NET's: $&amp; and $$ stay,
    /// $&lt;name&gt; becomes ${name} where the pattern has that named group (else the "$&lt;" stays as typed and the rest is read as ordinary text), and $1 to $99 become ${n} as JavaScript reads them: two digits where that group
    /// exists, else one digit and the next as text, else a dollar sign. .NET's own ${…}, $`, $', $_ and $+ are refused,
    /// and any other $ is a dollar sign.
    /// </summary>
    private static string? Template(string replacement, Regex pattern, out ShellResult? error)
    {
        error = null;
        var groups = pattern.GetGroupNumbers().Max();
        var names = pattern.GetGroupNames().Where(n => !int.TryParse(n, out _)).ToHashSet();
        var result = new System.Text.StringBuilder(replacement.Length);
        for (var i = 0; i < replacement.Length; i++)
        {
            var next = i + 1 < replacement.Length ? replacement[i + 1] : '\0';
            if (replacement[i] != '$') result.Append(replacement[i]);
            else if (next is '$' or '&') result.Append('$').Append(replacement[++i]);
            else if (next is >= '1' and <= '9')
            {
                var two = i + 2 < replacement.Length && char.IsAsciiDigit(replacement[i + 2]) ? (next - '0') * 10 + (replacement[i + 2] - '0') : 0;
                var group = two >= 1 && two <= groups ? two : next - '0';
                if (group > groups) result.Append("$$");
                else
                {
                    result.Append("${").Append(group).Append('}');
                    i += group >= 10 ? 2 : 1;
                }
            }
            else if (next == '<' && replacement.IndexOf('>', i + 2) is var close && close > i + 2)
            {
                // Only a named group of the pattern; any other name (or a number) stays as typed.
                if (names.Contains(replacement[(i + 2)..close])) result.Append("${").Append(replacement, i + 2, close - i - 2).Append('}');
                else
                {
                    // Only the "$<" is kept; the rest is read like any other text.
                    result.Append("$$<");
                    i++;
                    continue;
                }

                i = close;
            }
            else if (next is '{' or '`' or '\'' or '_' or '+')
            {
                error = ShellResult.Error($"replace: new_text: ${next} is not understood; write $<name> for a named group, $1 for a numbered one, $& for the whole match, $$ for a dollar sign");
                return null;
            }
            else result.Append("$$");
        }

        return result.ToString();
    }

    /// <summary>Start indexes of the non-overlapping occurrences; with <paramref name="word"/>, only where
    /// neither side touches a letter, digit or underscore (like rg -w).</summary>
    public static List<int> Matches(string text, string value, bool word, bool ignoreCase = false)
    {
        var comparison = ignoreCase ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal;
        var result = new List<int>();
        for (var i = text.IndexOf(value, comparison); i >= 0; i = text.IndexOf(value, i + (result.Count > 0 && result[^1] == i ? value.Length : 1), comparison))
        {
            var end = i + value.Length;
            if (word && ((i > 0 && IsWordChar(text[i - 1])) || (end < text.Length && IsWordChar(text[end])))) continue;
            result.Add(i);
        }

        return result;
    }

    private static bool IsWordChar(char c) => char.IsLetterOrDigit(c) || c == '_';

    private static string Normalize(string text) => text.Replace("\r\n", "\n", StringComparison.Ordinal);

    private static string Replace(string text, List<Span> spans)
    {
        var result = new System.Text.StringBuilder(text.Length);
        var last = 0;
        foreach (var span in spans)
        {
            result.Append(text, last, span.Index - last).Append(span.Replacement);
            last = span.Index + span.Length;
        }

        return result.Append(text, last, text.Length - last).ToString();
    }

    private static List<ReplaceMatch> MatchesOf(string text, List<Span> spans)
    {
        var lineStarts = LineStarts(text);
        return [.. spans.Select(span =>
        {
            var line = Array.BinarySearch(lineStarts, span.Index) is var at && at >= 0 ? at : ~at - 1;
            var lineEnd = text.IndexOf('\n', span.Index + span.Length) is var e && e >= 0 ? e : text.Length;
            var end = span.Index + span.Length;
            // Cut between characters, never inside a surrogate pair.
            var from = Math.Max(lineStarts[line], span.Index - Context);
            if (from > lineStarts[line] && char.IsLowSurrogate(text[from])) from++;
            var to = Math.Min(lineEnd, end + Context);
            if (to < lineEnd && char.IsHighSurrogate(text[to - 1])) to--;
            var before = from > lineStarts[line] ? "…" : "";
            var window = before + text[from..to] + (to < lineEnd ? "…" : "");
            var start = before.Length + span.Index - from;
            return new ReplaceMatch(line + 1, window, start, start + span.Length, span.Replacement);
        })];
    }

    private static string Excerpt(string path, ReplaceMatch match)
    {
        var text = match.LineText;
        var to = Math.Min(text.Length, match.End + ExcerptContext);
        var before = (match.Start > ExcerptContext ? "…" : "") + text[Math.Max(0, match.Start - ExcerptContext)..match.Start];
        var after = text[match.End..to] + (to < text.Length ? "…" : "");
        return $"{path}:{match.Line}: {before}[-{text[match.Start..match.End]}-]{{+{match.Replacement}+}}{after}".Replace("\n", "⏎", StringComparison.Ordinal);
    }

    private static int[] LineStarts(string text)
    {
        var starts = new List<int> { 0 };
        for (var i = 0; i < text.Length; i++)
        {
            if (text[i] == '\n') starts.Add(i + 1);
        }

        return [.. starts];
    }

    /// <summary>Single quotes for the shell, as sh's tokenizer reads them.</summary>
    private static string Quote(string text) => "'" + text.Replace("'", "'\\''", StringComparison.Ordinal) + "'";

    private static string Where(VaultPath path, int notes) => notes == 1 && path.IsNote ? $"in {path.Value}" : $"below {path.Value}";

    private static string Count(int n, string noun, string? plural = null) => n == 1 ? $"1 {noun}" : $"{n} {plural ?? noun + "s"}";
}
