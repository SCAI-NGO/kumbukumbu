// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sections;

namespace Kumbu.Core.Sh;

/// <summary>
/// The note a path means when it names nothing as given: a place as rg, callouts and tasks print it ("note.md:3"), or
/// a note without its ".md" ("/Work/plan", "/Work/plan#Goals"); and a path with spaces that came apart for want of
/// quotes. Only ever asked after a command failed, and only an existing note or path counts, so nothing that works
/// changes meaning.
/// </summary>
public static partial class PastedPaths
{
    /// <summary>The most words one unquoted path is rejoined from.</summary>
    private const int MaxWords = 32;

    /// <summary>The most paths one failing line is looked up for. Each lookup asks the store what lies below the path, which
    /// walks the vault, and a line has as many words as its writer likes: past this, the rest stays as typed. Twice
    /// <see cref="MaxWords"/>: room for one path of that many words and the paths around it.</summary>
    private const int MaxLookups = 64;

    private sealed class Lookups
    {
        public int Left { get; set; } = MaxLookups;
    }

    /// <summary>The changed arguments, and whether a path with spaces had to be rejoined; null if nothing changed.</summary>
    public sealed record Repair(List<string> Args, bool Joined);

    /// <summary><paramref name="arg"/> pointed at the note it means, or null where it names something as it is or no note fits.</summary>
    public static async Task<string?> NoteAsync(INoteReader notes, string arg, CancellationToken ct) =>
        !arg.StartsWith('/') || await ExistsAsync(notes, arg, new Lookups(), ct) ? null : await MeantAsync(notes, arg, ct);

    /// <summary>The note a path that names nothing means, or null.</summary>
    private static async Task<string?> MeantAsync(INoteReader notes, string arg, CancellationToken ct)
    {
        foreach (var candidate in Candidates(arg))
        {
            if (VaultPath.TryParse(SectionAddress.Split(candidate).Path, out var path) && path.IsNote && await DrivePaths.NoteExistsAsync(notes, path, ct))
            {
                return candidate;
            }
        }

        return null;
    }

    /// <summary>The arguments with every path that names nothing pointed at what it means; null if none was.</summary>
    public static async Task<Repair?> ArgsAsync(INoteReader notes, IReadOnlyList<string> args, CancellationToken ct)
    {
        var result = new List<string>();
        var changed = false;
        var joined = false;
        var lookups = new Lookups();
        for (var i = 0; i < args.Count; i++)
        {
            if (!args[i].StartsWith('/') || lookups.Left == 0 || await ExistsAsync(notes, args[i], lookups, ct))
            {
                result.Add(args[i]);
                continue;
            }

            // The longest run of words that, joined by spaces, names something: "/Work/My" "Note.md" is "/Work/My Note.md".
            var found = (Text: (string?)null, End: i);
            for (var end = Math.Min(args.Count - 1, i + MaxWords - 1); end > i && found.Text is null && lookups.Left > 0; end--)
            {
                if (args.Skip(i + 1).Take(end - i).Any(a => a.StartsWith('-') || a.StartsWith('/'))) continue;
                var words = string.Join(' ', args.Skip(i).Take(end - i + 1));
                found = (await ExistsAsync(notes, words, lookups, ct) ? words : await MeantAsync(notes, words, ct), end);
            }

            if (found.Text is not null)
            {
                result.Add(found.Text);
                i = found.End;
                changed = joined = true;
            }
            else if (await MeantAsync(notes, args[i], ct) is { } note)
            {
                result.Add(note);
                changed = true;
            }
            else result.Add(args[i]);
        }

        return changed ? new Repair(result, joined) : null;
    }

    /// <summary>One argument as typed on a command line: quoted where it holds a space or a character the shell reads.</summary>
    public static string Quote(string arg) =>
        arg.Length > 0 && !arg.Any(c => char.IsWhiteSpace(c) || c is '"' or '\'' or '\\' or '|' or '&' or ';' or '<' or '>' or '$' or '`')
            ? arg
            : "\"" + arg.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("\"", "\\\"", StringComparison.Ordinal) + "\"";

    private static IEnumerable<string> Candidates(string arg)
    {
        if (Place().Match(arg) is { Success: true } place) yield return place.Groups[1].Value;
        if (arg.EndsWith(".md", StringComparison.Ordinal) || arg.Contains(".md#", StringComparison.Ordinal)) yield break;
        // A '#' may be part of a name, so the note without a section is tried too.
        var hash = arg.IndexOf('#');
        if (hash > 0) yield return arg[..hash] + ".md" + arg[hash..];
        yield return arg + ".md";
    }

    /// <summary>Whether the path, without a section, names a note, a file, a folder or a vault as given.</summary>
    private static async Task<bool> ExistsAsync(INoteReader notes, string arg, Lookups lookups, CancellationToken ct)
    {
        lookups.Left--;
        if (!VaultPath.TryParse(SectionAddress.Split(arg).Path, out var path)) return false;
        // A drive's file by its listing: asking for its text would fetch it from the server.
        if (path.IsRoot || await DrivePaths.NoteExistsAsync(notes, path, ct) || await StoreAttachments.GetAsync(notes, path, ct) is not null) return true;
        if ((await notes.ListNotesUnderAsync(path, ct)).Count > 0 || (await StoreAttachments.UnderAsync(notes, path, ct)).Count > 0) return true;
        return path.Segments.Count == 1 && (await notes.ListVaultsAsync(ct)).Contains(path.Segments[0]);
    }

    /// <summary>"/Work/plan.md:12", "/Work/plan.md:12:" or "/Work/plan.md:12:4": a line (and column) in a note.</summary>
    [GeneratedRegex(@"^(.+\.md):\d+(?::\d+)?:?$")]
    private static partial Regex Place();
}
