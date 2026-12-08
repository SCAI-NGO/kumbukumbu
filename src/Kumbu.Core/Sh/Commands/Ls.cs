// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Sh.Commands;

public sealed class Ls(INoteReader notes) : ICommand
{
    public string Name => "ls";

    private static readonly Option[] Spec = [new('l', "long"), new('a', "archive")];

    public string Usage => "ls [-l] [-a|--archive] [path]";

    public string Summary => "list a directory; no path lists the vaults";

    public string Help => """
        ls [-l] [-a|--archive] [path]
          List a directory. Directories end with '/'. Without a path, list the vaults; a vault shared
          with you shows its owner and what you may do in it: garten/ (shared by "Alice", read).
          A vault, note or attachment marked read-only says so, (read-only) with -l for a file: leave
          it as it is, its mark is the person's.
          A vault its owner marked Not for AI says so: diary/ (not for AI). Leave it alone unless
          the user asks for it.
          A note's path lists just that path. An attachment is listed with its kind, an image's
          pixel size and its file size: shot.png  image 1440×3120 412 KB, data.csv  text 2 KB,
          report.docx  file 2.1 MB.
          A vault's listing leaves out _archive/; ls /Work/_archive/ lists what it holds.
          _archive/ is the vault's archive (see 'help archive'); hiding it is about attention, not
          access: whoever may read the vault may read it.

          -l, --long      add what each entry weighs and when it last changed (UTC, as 'history' shows it): a note its
                          size, a folder the newest change below it, an attachment its summary; columns aligned;
                          the list of vaults stays as it is
          -a, --archive   list the vault's _archive/ too; -la and -al combine the two flags

          ls
          ls /Demo/projects
          ls -l /Demo
          ls /Demo | wc -l
        """;

    public bool ReadsInput => false;

    private static string LevelText(AccessLevel level) => level.ToString().ToLowerInvariant();

    private static string TimeText(DateTime? at) => at is { } t ? "  " + History.Time(t) : "";

    /// <summary>The -l lines: name, size or summary, time, each column as wide as its widest entry, and the mark of a
    /// read-only file (ADR 0147).</summary>
    private static List<string> Columns(List<string> keys, Dictionary<string, (string Plain, string Info, DateTime? At, bool ReadOnly)> entries)
    {
        var nameWidth = keys.Max(k => k.Length);
        var infoWidth = keys.Max(k => entries[k].Info.Length);
        return [.. keys.Select(k =>
        {
            var (_, info, at, readOnly) = entries[k];
            var line = k.PadRight(nameWidth) + (infoWidth > 0 ? "  " + info.PadRight(infoWidth) : "") + TimeText(at) + ReadOnlyText(readOnly);
            return line.TrimEnd();
        })];
    }

    private static string ReadOnlyText(bool readOnly) => readOnly ? "  " + ReadOnlyMark : "";

    private const string ReadOnlyMark = "(read-only)";

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (CommandArgs.RefuseVersion(Name, args, "ls lists directories, which have none") is { } versionError) return versionError;
        if (!Options.TryParse(Name, args, Spec, out var options, out var optionError)) return optionError;
        var operands = options.Operands;
        if (operands.Count > 1) return ShellResult.Error("ls: too many arguments");

        var dir = VaultPath.Root;
        if (operands.Count == 1 && !CommandArgs.TryParsePath(Name, operands[0], out dir, out var pathError))
        {
            return pathError!;
        }

        if (dir.IsRoot)
        {
            // Vaults exist on their own, so an empty one is listed too. Saying what is missing keeps an
            // agent from mistaking locked or damaged data for an empty memory and starting from scratch.
            var lines = new List<string>();
            foreach (var vault in (await notes.ListVaultsAsync(ct)).Order(TextOrder.Default))
            {
                // The caller's effective level, so an agent knows before it tries to write; a read-only mark (ADR 0147);
                // and the owner's mark Not for AI (ADR 0144), so a well-behaved agent leaves the vault alone unless the
                // user asks.
                var info = await notes.VaultInfoAsync(vault, ct);
                var marks = new List<string>();
                if (info is { Owner: { } owner }) marks.Add($"shared by {owner}, {LevelText(info.Level)}");
                if (info is { ReadOnly: true }) marks.Add("read-only");
                if (info is { NotForAi: true }) marks.Add("not for AI");
                lines.Add(marks.Count == 0 ? vault + "/" : $"{vault}/ ({string.Join("; ", marks)})");
            }

            if (lines.Count == 0) lines.Add("(no vaults)");
            if (await notes.CountLockedVaultsAsync(ct) is var locked and > 0)
            {
                lines.Add($"({locked} {(locked == 1 ? "vault" : "vaults")} in the database {(locked == 1 ? "doesn't" : "don't")} open with this token; the server log says how to recover {(locked == 1 ? "it" : "them")})");
            }

            if (await notes.CountDamagedAsync(dir, ct) is var damagedAll and > 0) lines.Add(Damage.Summary(damagedAll));
            return ShellResult.Ok(string.Join('\n', lines));
        }

        var below = await notes.ListNotesUnderAsync(dir, ct);
        var all = await StoreAttachments.UnderAsync(notes, dir, ct);
        // The folder's own marker adds no entry: a folder that holds nothing else lists as empty.
        var files = all.Where(f => f.Path.Segments.Count != dir.Segments.Count + 1 || !FolderMarker.Is(f.Path)).ToList();
        var isVault = dir.Segments.Count == 1 && (await notes.ListVaultsAsync(ct)).Contains(dir.Segments[0]);
        var damaged = isVault ? await notes.CountDamagedAsync(dir, ct) : 0;
        if (below.Count == 0 && files.Count == 0 && (isVault || all.Count > 0))
        {
            return ShellResult.Ok(damaged > 0 ? Damage.Summary(damaged) : "");
        }

        if (below.Count == 0 && files.Count == 0)
        {
            if (await notes.ReadAsync(dir, ct) is not null)
            {
                if (!options.Has("long")) return ShellResult.Ok(dir.Value);
                var own = (await notes.ListNoteStampsAsync(dir, ct)).Single(n => n.Path == dir);
                return ShellResult.Ok($"{dir.Value}  {AttachmentText.Size(own.Size)}{TimeText(own.At)}{ReadOnlyText(own.ReadOnly)}");
            }

            if (await StoreAttachments.GetAsync(notes, dir, ct) is { } attachment)
            {
                var summary = $"{dir.Value}  {AttachmentText.Summary(attachment.Current)}";
                return ShellResult.Ok(options.Has("long") ? summary + TimeText(attachment.LastWriteAt) + ReadOnlyText(attachment.ReadOnly.Any) : summary);
            }

            return ShellResult.Error($"ls: cannot access '{dir.Value}': No such file or directory");
        }

        // Left out only here, after the checks above: a vault holding nothing but its archive lists as empty.
        var archive = ArchiveFolder.Shown(dir, options.Has("archive"));
        below = archive ? below : below.Where(n => !ArchiveFolder.Contains(n)).ToList();
        files = archive ? files : files.Where(f => !ArchiveFolder.Contains(f.Path)).ToList();

        // Sorted by name; an attachment's line adds what it is after its name. -l adds each entry's size or summary
        // and time, a folder's time being the newest below it.
        var entries = new Dictionary<string, (string Plain, string Info, DateTime? At, bool ReadOnly)>(StringComparer.Ordinal);
        var depth = dir.Segments.Count;
        var detailed = options.Has("long");
        var stamps = detailed ? (await notes.ListNoteStampsAsync(dir, ct)).ToDictionary(n => n.Path) : [];
        void Add(VaultPath path, string plain, string info, DateTime? at, bool readOnly)
        {
            var name = path.Segments[depth];
            var folder = path.Segments.Count > depth + 1;
            var key = folder ? name + "/" : name;
            var newest = entries.TryGetValue(key, out var known) && known.At is { } seen && (at is not { } now || seen > now) ? seen : at;
            entries[key] = folder ? (key, "", newest, false) : (plain, info, at, readOnly);
        }

        foreach (var note in below)
        {
            stamps.TryGetValue(note, out var stamp);
            Add(note, note.Segments[depth], stamp is null ? "" : AttachmentText.Size(stamp.Size), stamp?.At, stamp?.ReadOnly == true);
        }

        foreach (var file in files) Add(file.Path, $"{file.Path.Segments[depth]}  {AttachmentText.Summary(file.Current)}", AttachmentText.Summary(file.Current), file.LastWriteAt, file.ReadOnly.Any);

        var keys = entries.Keys.ToList();
        keys.Sort(TextOrder.Default);
        var sorted = detailed ? Columns(keys, entries) : keys.Select(k => entries[k].Plain).ToList();
        if (damaged > 0) sorted.Add(Damage.Summary(damaged));
        return ShellResult.Ok(string.Join('\n', sorted));
    }
}
