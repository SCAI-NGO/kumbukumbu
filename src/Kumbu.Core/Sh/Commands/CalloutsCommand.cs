// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Callouts;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Sh.Commands;

public sealed class CalloutsCommand(INoteReader notes, WriterMarks? marks = null) : ICommand
{
    public string Name => "callouts";

    private static readonly Option[] Spec = [new(null, "type", TakesValue: true), new(null, "answered"), new(null, "all"), new(null, "archive")];

    // Room left under the shell's limit for the shared-vault notice and the line that says how many more there are.
    private const int Reserve = 2_000;
    private const int TitleChars = 120;

    public string Usage => "callouts [--type T] [--answered | --all] [--archive] [path]";

    public string Summary => "the callouts in notes, such as the questions left for an agent";

    public string Help => """
        callouts [--type T] [--answered | --all] [--archive] [path]
          The callouts below a path (default: every vault), as Obsidian renders them: a quote line of any
          depth ('>', '> >') that starts with [!type], not in the frontmatter, code or %% comments. One per
          line as path:line  type  title, the type in lower case with its fold mark (+ open, - folded).

          --type T     only callouts of this type (case doesn't count; aliases such as faq aren't question)
          --answered   with --type question: only the answered questions, folded with [!question]-
          --all        with --type question: the open and the answered ones
          --archive    take in the notes in a vault's archive (_archive/) too

        A question is open while it reads [!question] or [!question]+; --type question lists the open ones.
        Lines that start with [!type] but lack the '>' render as plain text: they follow under
        "Not callouts (no '>')", for the person to fix.

        A comment is a > [!comment] callout under the block it speaks of, titled with the commented text in
        quotes and without an author (the history knows who wrote it); @name in it mentions someone, and
        resolving it folds it with [!comment]-. Write one with edit like any text: callouts --type comment.

          callouts --type question /Work
          callouts --type question --answered
          callouts /Work/Project.md
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (CommandArgs.RefuseVersion(Name, args, "callouts reads every note below a path") is { } versionError) return versionError;
        if (!Options.TryParse(Name, args, Spec, out var options, out var optionError)) return optionError;
        if (options.Operands.Count > 1) return ShellResult.Error($"callouts: too many arguments ({Usage}){CommandArgs.QuoteHint}");
        var type = options.Value("type")?.ToLowerInvariant();
        var answered = options.Has("answered");
        var all = options.Has("all");
        if (answered && all) return ShellResult.Error("callouts: --answered and --all exclude each other");
        if ((answered || all) && type != "question") return ShellResult.Error($"callouts: --{(answered ? "answered" : "all")} needs --type question: only a question has an answered state");

        var scope = VaultPath.Root;
        if (options.Operands.Count == 1 && !CommandArgs.TryParsePath(Name, options.Operands[0], out scope, out var pathError)) return pathError!;
        var (found, _, readError) = await TagsCommand.ReadScopeAsync(notes, Name, scope, options.Has("archive"), ct);
        if (found is null) return readError!;

        var rows = new List<(VaultPath Path, Callout Callout)>();
        var near = new List<(VaultPath Path, Callout Callout)>();
        foreach (var note in found.OrderBy(n => n.Path.Value, TextOrder.Default))
        {
            var (callouts, nearly) = CalloutReader.Read(Lines.Split(note.Content));
            rows.AddRange(callouts.Where(c => Keeps(c, type, answered, all)).Select(c => (note.Path, c)));
            near.AddRange(nearly.Where(c => type is null || c.Type == type).Select(c => (note.Path, c)));
        }

        var output = new List<string>();
        var length = 0;
        var left = rows.Count + near.Count;
        bool Add(string line)
        {
            if (length + line.Length + 1 > OutputLimit.MaxChars - Reserve) return false;
            output.Add(line);
            length += line.Length + 1;
            return true;
        }

        if (rows.Count == 0) Add(Nothing(type, answered, all));
        foreach (var row in rows)
        {
            if (!Add(Row(row.Path, row.Callout))) break;
            left--;
        }

        if (near.Count > 0 && left == near.Count && Add("Not callouts (no '>'):"))
        {
            foreach (var row in near)
            {
                if (!Add(Row(row.Path, row.Callout))) break;
                left--;
            }

            if (left == 0) output.Add("add '>' at the line's start");
        }

        if (left > 0) output.Add($"[{left} more callouts; narrow the path or use --type]");
        var result = ShellResult.Ok(Lines.Join(output));
        // The callouts shown, then the lines under "Not callouts": text of the same notes, which the answer-questions skill has the agent read.
        var shown = rows.Take(rows.Count - Math.Max(0, left - near.Count)).Concat(near.Take(Math.Max(0, near.Count - left))).Select(r => r.Path);
        return marks is not null && await marks.NoticeAsync(shown, ct) is { } written ? result with { Notice = written } : result;
    }

    private static bool Keeps(Callout c, string? type, bool answered, bool all) =>
        type is null || (c.Type == type && (type != "question" || all || c.Answered == answered));

    private static string Nothing(string? type, bool answered, bool all) => type switch
    {
        null => "no callouts",
        "question" when all => "no question callouts",
        "question" => answered ? "no answered questions" : "no open questions",
        _ => $"no {type} callouts",
    };

    private static string Row(VaultPath path, Callout c)
    {
        // Never cut between the halves of a surrogate pair.
        var cut = c.Title.Length > TitleChars && char.IsHighSurrogate(c.Title[TitleChars - 1]) ? TitleChars - 1 : TitleChars;
        var title = c.Title.Length == 0 ? "(no title)" : c.Title.Length > TitleChars ? c.Title[..cut] + "…" : c.Title;
        return $"{path.Value}:{c.Line + 1}  {c.Type}{c.Fold}  {title}";
    }
}
