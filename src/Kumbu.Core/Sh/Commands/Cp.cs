// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Sh.Commands;

public sealed class Cp(INoteStore notes, TreeWriter trees) : ICommand
{
    public string Name => "cp";

    public string Usage => "cp <path>… <target>";

    public string Summary => "copy a note, an attachment or a folder (path ending in /), also into another vault";

    public string Help => """
        cp <path> <target>
          Copy one note or attachment (any file: an image, a PDF, a text file …). The target is a new
          path, or a folder (ending in '/', an existing one, or a vault) to copy it into under its name.
          Nothing is ever overwritten. The copy starts its own history; its text is the source's.
        cp <folder>/ <target>
          Copy a folder with every note and attachment below it, keeping the structure: into <target>
          if that folder exists, otherwise as <target>. The '/' after the folder is required.
        cp <path>… <folder>/
          Copy several into one folder, which must end in '/'. Each source is copied on its own and
          gets a line; one that fails doesn't stop the others.
        Within a vault a copy changes no link. Into another vault (you need write access there) the
        files its notes link to or embed come along as copies, unless the same file is there already,
        and links to what was copied are rewritten to lead to the copies; links to notes that stayed
        behind now lead nowhere, and the output counts them. Skills go to another vault on the Skills
        screen, not with cp. To move into another vault, use mv.

          cp /Demo/plan.md /Demo/archive/plan-v1.md
          cp /Demo/plan.md /Private/
          cp /Demo/projects/ /Private/projects/
          cp /Demo/a.md /Demo/Screens/shot.png /Private/inbox/
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (CommandArgs.CheckOptions(Name, args) is { } optionError) return optionError;
        if (args.Count < 2) return ShellResult.Error("cp: missing operand (cp <path> <target>)");
        if (args.Any(o => SectionAddress.Split(o).Fragment is not null)) return ShellResult.Error("cp: copies whole notes; to copy a section, cat it and write it");
        if (!CommandArgs.TryParsePath(Name, args[^1], out var target, out var targetError)) return targetError!;
        if (args.Count == 2)
        {
            return CommandArgs.TryParsePath(Name, args[0], out var only, out var onlyError)
                ? await CopyOneAsync(only, args[0].EndsWith('/'), target, args[1].EndsWith('/'), ct)
                : onlyError!;
        }

        if (!args[^1].EndsWith('/')) return ShellResult.Error("cp: with several sources the target must be a folder, ending in '/'");
        var lines = new List<string>();
        ShellResult? firstFailure = null;
        foreach (var arg in args.Take(args.Count - 1))
        {
            var result = CommandArgs.TryParsePath(Name, arg, out var source, out var sourceError)
                ? await CopyOneAsync(source, arg.EndsWith('/'), target, targetIsFolder: true, ct)
                : sourceError!;
            if (result.IsError) firstFailure ??= result;
            lines.Add(result.Output);
        }

        var output = string.Join('\n', lines);
        // The first failure's code (read-only, structural…) stays, so callers still tell why.
        return firstFailure is null ? ShellResult.Ok(output) : firstFailure with { Output = output };
    }

    private async Task<ShellResult> CopyOneAsync(VaultPath source, bool sourceIsFolder, VaultPath target, bool targetIsFolder, CancellationToken ct)
    {
        if (await SourceProblemAsync(notes, Name, source, sourceIsFolder, target, ct) is { } problem) return problem;
        var to = await CopyTarget.ResolveAsync(notes, source, sourceIsFolder, target, targetIsFolder, freeName: false, ct);
        var change = to.Vault == source.Vault ? await trees.CopyAsync(source, to, deep: true, overwrite: false, ct) : await trees.CopyAcrossAsync(source, to, ct);
        return change.Result;
    }

    /// <summary>The trailing '/' says "the folder", as in mv: a mistyped note name never copies or moves a folder. Null
    /// when the source is what its '/' says. A copy or move out of a drive or into one is refused first, before the source
    /// is read (<see cref="TreeWriter"/>).</summary>
    public static async Task<ShellResult?> SourceProblemAsync(INoteStore notes, string command, VaultPath source, bool sourceIsFolder, VaultPath target, CancellationToken ct)
    {
        if (await TreeWriter.DriveRefusalAsync(notes, command, source, target, ct) is { } drive) return drive;
        var file = await notes.GetAsync(source, ct) is not null || await Attachments.StoreAttachments.GetAsync(notes, source, ct) is not null;
        if (sourceIsFolder != file) return null;
        if (!file && (await notes.ListNotesUnderAsync(source, ct)).Count == 0 && (await Attachments.StoreAttachments.UnderAsync(notes, source, ct)).Count == 0)
        {
            return ShellResult.Error($"{command}: {source.Value}{(sourceIsFolder ? "/" : "")}: No such file or directory") with { Kind = ShellErrorKind.NotFound };
        }

        return ShellResult.Error(file
            ? $"{command}: {source.Value}/: Not a directory (to {(command == "cp" ? "copy" : "move")} the {(source.IsAttachment ? "attachment" : "note")}, leave out the '/')"
            : $"{command}: {source.Value}: Is a directory (to {(command == "cp" ? "copy" : "move")} the folder, write {source.Value}/)") with { Kind = ShellErrorKind.Invalid };
    }
}
