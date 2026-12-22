// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Calendar;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh.Commands;

namespace Kumbu.Core.Sh;

/// <summary>Parses a command line into a pipeline, runs its stages in order and caps the output.</summary>
public sealed class Shell
{
    // What models reach for first, and what to use here instead.
    private static readonly Dictionary<string, string> Hints = new(StringComparer.Ordinal)
    {
        ["touch"] = "use the write tool to create a note",
        ["echo"] = "use the write or edit tool to change a note",
        ["grep"] = "use rg (try 'help rg')",
        ["egrep"] = "use rg (try 'help rg')",
        ["find"] = "use rg --files, e.g. rg --files /Work | rg -i plan",
        ["cd"] = "there is no working directory; use absolute paths",
        ["pwd"] = "there is no working directory; use absolute paths",
        ["tree"] = "use ls, or rg --files /Vault for every note below it",
        ["less"] = "use cat, with head or tail for parts",
        ["more"] = "use cat, with head or tail for parts",
    };

    // Insertion order is the order of the help list.
    private readonly Dictionary<string, ICommand> _commands = new(StringComparer.Ordinal);
    private readonly Checkpoints _checkpoints;
    private readonly Func<DateTime> _now;
    private readonly IShellObserver? _observer;
    private readonly IAttachmentPixels? _pixels;
    private readonly ICallerZone _zone;
    private readonly INoteStore _notes;

    public Shell(
        INoteStore notes, NoteWriter writer, NoteMover mover, Checkpoints? checkpoints = null, Search.ISearchIndex? search = null, IShellObserver? observer = null,
        IAttachmentPixels? pixels = null, IWriterLabels? labels = null, Publishing.IPublisher? publisher = null, string version = "0.0.0-dev",
        IStorageFigures? figures = null, Skills.ISkillUpdates? updates = null, ICallerZone? zone = null, Search.IHeavyCalls? heavy = null,
        Curl.IFetcher? fetcher = null, Curl.IFetchLog? fetchLog = null, Filters.IFilterRunner? filters = null, IHistoryCursors? cursors = null,
        Proposals.IAgentProposals? proposals = null, External.IExternalSources? external = null, IAiProviders? aiProviders = null, Proposals.IDriveRemovals? drives = null,
        Jobs.IBackgroundJobs? jobs = null)
    {
        _observer = observer;
        _notes = notes;
        _pixels = pixels;
        _now = () => writer.Now;
        _zone = zone ?? ServerZone.Instance;
        _checkpoints = checkpoints ?? new Checkpoints(notes, writer, new Plans(), labels: labels);
        var files = writer.ForAttachments();
        var marks = new WriterMarks(notes, labels ?? PlainWriterLabels.Instance);
        var trees = new TreeWriter(notes, mover.Time, writer.Caller);
        ICommand[] commands =
        [
            .. ReadingCommands(notes, _now, _zone, pixels, marks: marks),
            new Csv(notes, marks),
            new Semsearch(notes, search ?? new Search.NoSearchIndex(), pixels, marks), new Similar(notes, search ?? new Search.NoSearchIndex(), mover.Time, heavy, marks),
            new Html(notes, marks), new Xml(notes, marks),
            new QueryCommand(notes, _now, _zone, search ?? new Search.NoSearchIndex(), files, marks, heavy),
            .. pixels is null ? Array.Empty<ICommand>() : [new Img(notes, pixels), new PdfCommand(notes, pixels)],
            .. pixels is null || files is null ? Array.Empty<ICommand>() : [new PdfImages(notes, pixels, files, mover.Time)],
            new HandoffCommand(notes, labels ?? PlainWriterLabels.Instance, new Handoffs.HandoffService(notes, writer, _now, _zone)),
            new AgentTaskCommand(notes, labels ?? PlainWriterLabels.Instance, new AgentTasks.AgentTaskService(notes, writer, _now, _zone)),
            new History(notes, () => writer.Now, labels, writer.Caller, cursors), new Blame(notes, labels), new DiffCommand(notes, _checkpoints, labels, marks), new Restore(notes, writer, _checkpoints, files),
            new CurlCommand(notes, _now, mover.Time, files, fetcher, fetchLog, marks, filters), new ExternalCommand(external), new FilterCommand(notes, mover.Time, files, filters, marks),
            new Mv(mover, notes, trees), new Cp(notes, trees), new ArchiveCommand(notes, mover, mover.Time), .. files is null ? Array.Empty<ICommand>() : [new Mkdir(files)], new Rm(writer, files, drives), new Trash(notes, labels),
            new Df(notes, figures ?? NoStorageFigures.Instance), new Du(notes),
            new Mkcp(_checkpoints), new Lscp(_checkpoints), new Rmcp(_checkpoints),
            new SkillsCommand(new Skills.SkillDirectory(notes, labels ?? PlainWriterLabels.Instance), notes, writer, search ?? new Search.NoSearchIndex(), updates ?? Skills.NoSkillUpdates.Instance, marks),
            new PublishCommand(publisher, () => writer.Now),
            new Untrusted(proposals),
            new AiCommand(aiProviders ?? NoAiProviders.Instance), new JobsCommand(notes, jobs ?? Jobs.NoBackgroundJobs.Instance),
            new Uname(version), new Tour(), new Help(_commands),
        ];
        foreach (var command in commands)
        {
            _commands[command.Name] = command;
        }

        // calendar reads and writes under one name; the reader in ReadingCommands stays for checkpoints. Replacing it keeps its place in help.
        var board = new Board.BoardService(notes, writer, mover, mover.Time, writer.Caller);
        _commands["calendar"] = new CalendarCommand(notes, _now, _zone, new CalendarService(notes, writer, board, _now, _zone));
    }

    /// <summary>Adds a command after the built-in ones; for tests of what the shell does with a kind of command.</summary>
    internal void Register(ICommand command) => _commands[command.Name] = command;

    /// <summary>Whether the shell has a command of this name, built in or registered.</summary>
    public bool HasCommand(string name) => _commands.ContainsKey(name);

    internal static readonly string[] Readers = ["ls", "cat", "outline", "rg", "links", "backlinks", "tags", "callouts", "board", "calendar", "tasks", "head", "tail", "wc", "sort"];

    /// <summary>The commands that only read, which read a pasted path as the note it means (<see cref="PastedPaths"/>).</summary>
    private static readonly HashSet<string> Lenient =
    [
        .. Readers, "graph", "semsearch", "similar", "csv", "html", "xml", "img", "pdf", "history", "blame", "diff",
    ];

    /// <summary>The commands that only read notes (<see cref="Readers"/>): they run on a checkpoint as they do on the current state.</summary>
    private static ICommand[] ReadingCommands(INoteReader notes, Func<DateTime> now, ICallerZone zone, IAttachmentPixels? pixels, bool live = true, WriterMarks? marks = null) =>
    [
        new Ls(notes), new Cat(notes, pixels, marks), new OutlineCommand(notes, marks), new Rg(notes, live ? pixels : null, marks),
        new LinksCommand(notes), new Backlinks(notes), new GraphCommand(notes), new TagsCommand(notes), new CalloutsCommand(notes, marks), new BoardCommand(notes, now),
        new CalendarCommand(notes, now, zone), new TasksCommand(notes, now, zone),
        new Head(notes, marks), new Tail(notes, marks), new Wc(notes), new Sort(notes, marks),
    ];

    public async Task<ShellResult> RunAsync(string commandLine, CancellationToken ct)
    {
        if (!Pipeline.TryParse(commandLine, out var stages, out var error))
        {
            return OutputLimit.Apply(ShellResult.Error(error));
        }

        if (stages.Count == 0) return ShellResult.Error("sh: empty command");

        _observer?.Ran([.. stages.Select(s => s[0])]);

        if (stages.Count > 1 && stages.Select(s => s[0]).FirstOrDefault(n => _commands.TryGetValue(n, out var c) && c.ProducesImages) is { } shower)
        {
            return OutputLimit.Apply(ShellResult.Error($"sh: {shower} shows images and can't be part of a pipeline; run it on its own") with { Kind = ShellErrorKind.Invalid });
        }

        string? input = null;
        NoteVersion? version = null;
        var notices = new List<string>();
        var result = ShellResult.Ok("");
        foreach (var stage in stages)
        {
            var name = stage[0];
            if (!_commands.TryGetValue(name, out var command))
            {
                var hint = Hints.GetValueOrDefault(name, "try 'help'");
                return OutputLimit.Apply(ShellResult.Error($"command not found: {name} — {hint}"));
            }

            if (input is not null && !command.ReadsInput)
            {
                var filters = string.Join(", ", _commands.Values.Where(c => c.ReadsInput).Select(c => c.Name));
                return OutputLimit.Apply(ShellResult.Error($"sh: {name} does not read from a pipe; only {filters} do"));
            }

            var args = stage.Skip(1).ToList();
            var started = System.Diagnostics.Stopwatch.GetTimestamp();
            try
            {
                // "rg -- --help" searches for "--help"; only an option before "--" asks for help.
                if (args.TakeWhile(a => a != "--").Contains("--help")) result = ShellResult.Ok(Help.Of(command));
                else if (command is not (DiffCommand or Restore) && TakeCheckpoint(name, args, out var checkpoint, out var rest, out var optionError))
                {
                    result = optionError ?? await RunInCheckpointAsync(name, checkpoint!, rest, input, ct);
                }
                // curl never reads a pipe, so in a pipeline it stands first and its output goes on: it prints and writes nothing.
                else if (command is CurlCommand curl) result = await curl.RunAsync(args, piped: stages.Count > 1, ct);
                else if (command is FilterCommand filter) result = await filter.RunAsync(args, piped: stages.Count > 1, ct);
                else result = await command.RunAsync(args, input, ct);

                if (result.IsError && !args.Contains("--help") && !args.Any(a => a.StartsWith("--checkpoint", StringComparison.Ordinal))
                    && await PastedPaths.ArgsAsync(_notes, args, ct) is { } repair)
                {
                    // A path pasted from the output ("note.md:3", a note without ".md") is read as the note it names; a
                    // command that changes something, and a path with spaces that came apart, get the command that works.
                    var suggestion = string.Join(' ', [name, .. repair.Args.Select(PastedPaths.Quote)]);
                    if (repair.Joined) result = ShellResult.Error($"{name}: a path with spaces needs quotes: {suggestion}") with { Kind = ShellErrorKind.Invalid };
                    else if (Lenient.Contains(name) && !(command is CalendarCommand && CalendarCommand.WriteVerb(args) is not null))
                    {
                        args = repair.Args;
                        result = await command.RunAsync(args, input, ct);
                    }
                    else result = result with { Output = $"{result.Output} (did you mean: {suggestion})" };
                }
            }
            finally
            {
                _observer?.Timed(name, System.Diagnostics.Stopwatch.GetElapsedTime(started));
            }

            if (stages.Count == 1 && command is Cat cat && args.Count == 1)
            {
                var read = result;
                result = Cat.OutlineIfTooLong(args[0], result);
                result = await cat.AppendEmbedsAsync(args[0], read, result, ct);
            }

            // Like 'set -o pipefail': the first failing stage is the answer, not an empty count after it.
            if (result.IsError) break;
            if (result.Notice is { } notice && !notices.Contains(notice)) notices.Add(notice);
            input = result.Output;
            // The note a pipeline started from keeps its token, so 'cat x | head' can still lead to an edit.
            version ??= result.Version;
        }

        if (result is { IsError: false, Output.Length: 0, NoMatchHint: { } noMatch } && stages.Count == 1) result = ShellResult.Ok(noMatch);
        // Above the output, so a cut-off answer keeps it; never part of what a pipe passed on.
        if (!result.IsError && notices.Count > 0 && result.Parts is null)
        {
            result = result with { Output = string.Join('\n', notices) + (result.Output.Length > 0 ? "\n" + result.Output : "") };
        }

        return OutputLimit.Apply(result.IsError ? result : result with { Version = version });
    }

    /// <summary>Takes "--checkpoint NAME" or "--checkpoint=NAME" (before "--") out of the arguments.</summary>
    private static bool TakeCheckpoint(string command, List<string> args, out string? name, out List<string> rest, out ShellResult? error)
    {
        name = null;
        error = null;
        rest = [];
        var options = true;
        for (var i = 0; i < args.Count; i++)
        {
            if (args[i] == "--") options = false;
            if (options && args[i] == "--checkpoint")
            {
                if (i + 1 >= args.Count) error = ShellResult.Error($"{command}: option '--checkpoint' requires an argument (a name from 'lscp')");
                else name = args[++i];
            }
            else if (options && args[i].StartsWith("--checkpoint=", StringComparison.Ordinal)) name = args[i]["--checkpoint=".Length..];
            else rest.Add(args[i]);
        }

        return name is not null || error is not null;
    }

    /// <summary>
    /// Runs a reading command on a checkpoint instead of the current state. The checkpoint is found in the
    /// vault of the first path argument. No version block: what a checkpoint holds can be restored, not edited.
    /// </summary>
    private async Task<ShellResult> RunInCheckpointAsync(string name, string checkpoint, List<string> args, string? input, CancellationToken ct)
    {
        // curl fetches and writes: refused by name, as calendar's writing forms are below.
        if (name == "curl") return CurlCommand.CheckpointRefusal();
        if (!Readers.Contains(name)) return ShellResult.Error($"{name}: --checkpoint works with {string.Join(", ", Readers)}, diff and restore (see 'help checkpoints')");

        // calendar reads and writes under one name: only its reading forms run on a checkpoint.
        if (name == "calendar" && CalendarCommand.WriteVerb(args) is { } verb) return CalendarCommand.CheckpointRefusal(verb);

        if (input is not null) return ShellResult.Error($"{name}: --checkpoint reads notes from a checkpoint; right of a pipe there are none to read");
        if (args.Any(a => a == "--version" || a.StartsWith("--version=", StringComparison.Ordinal)))
        {
            return ShellResult.Error($"{name}: --checkpoint and --version can't go together; a checkpoint holds one version of each note");
        }

        var vaults = await _checkpoints.VaultsAsync(ct);
        var paths = args.Where(a => a.StartsWith('/'))
            .Select(a => VaultPath.TryParse(Sections.SectionAddress.Split(a).Path, out var p) ? p : null)
            .OfType<VaultPath>()
            .Where(p => !p.IsRoot && vaults.Contains(p.Segments[0]))
            .ToList();
        if (paths.Count == 0)
        {
            var vault = (await _checkpoints.VaultsWithAsync(checkpoint, ct)).FirstOrDefault() ?? vaults.FirstOrDefault() ?? "Vault";
            var example = string.Join(' ', [name, "--checkpoint", checkpoint, .. args.Select(a => a.Contains(' ') ? $"'{a}'" : a), "/" + vault]);
            return ShellResult.Error($"{name}: --checkpoint needs a path in the checkpoint's vault, e.g. {example}");
        }

        var (view, error) = await _checkpoints.OpenAsync(name, paths[0].Segments[0], checkpoint, ct);
        if (view is null) return error!;
        if (paths.FirstOrDefault(p => !view.Checkpoint.Relates(p)) is { } outside)
        {
            return ShellResult.Error($"{name}: {outside.Value} is not in checkpoint '{checkpoint}' (it covers {view.Checkpoint.Scope})");
        }

        // A file the checkpoint withholds from the caller (ADR 0153) is answered as absent by the command, as it is
        // now: neither "created since" nor an invitation to rm it.
        foreach (var path in paths.Where(p => view.Checkpoint.Covers(p) && !view.Checkpoint.Withheld.Contains(p)))
        {
            if (await view.ReadAsync(path, ct) is null && (await view.ListNotesUnderAsync(path, ct)).Count == 0 && await _checkpoints.ExistsNowAsync(path, ct))
            {
                return ShellResult.Error($"{name}: {path.Value} is not in checkpoint '{checkpoint}' (created since)");
            }
        }

        var command = ReadingCommands(view, _now, _zone, _pixels, live: false).Single(c => c.Name == name);
        var result = await command.RunAsync(args, null, ct);
        if (command is Cat && args.Count == 1) result = Cat.OutlineIfTooLong(args[0], result);
        return result with { Version = null };
    }
}
