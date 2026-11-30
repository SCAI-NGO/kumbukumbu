// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;

namespace Kumbu.Core.Curl;

/// <summary>A named source and the note it is read from; <paramref name="Digest"/> names this version of it (its path and
/// text), for the person's confirmation of a source another user wrote (audit 0.8.0, D5).</summary>
public sealed record ListedSource(VaultPath Path, SourceNote Source, string Digest)
{
    public static ListedSource Of(VaultPath path, string content) =>
        new(path, SourceNote.Read(content), Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(path.Value + "\n" + content))));
}

/// <summary>The named sources the caller can read, found as named queries are (<see cref="QueryCommand"/>): listed below a
/// path, outside the archive, in path order; named by a path, or by the file name of exactly one listed source, ignoring case.</summary>
public sealed class Sources(INoteReader notes)
{
    private const string Command = "curl";

    /// <summary>The notes below <paramref name="scope"/> that say they are a source; one with problems is listed too, so
    /// <c>curl inspect</c> can say what is wrong with it.</summary>
    public async Task<IReadOnlyList<ListedSource>> ListAsync(VaultPath scope, CancellationToken ct) =>
        [.. (await notes.ReadNotesUnderAsync(scope, ct))
            .Where(n => !ArchiveFolder.Contains(n.Path) && n.Content.Contains("source", StringComparison.Ordinal) && SourceNote.IsSource(n.Content))
            .OrderBy(n => n.Path.Value, TextOrder.Default)
            .Select(n => ListedSource.Of(n.Path, n.Content))];

    /// <summary>A source by its path (any note: one without <c>type: source</c> has that as its problem), or by the file
    /// name of the one listed source that has it; else the error to answer with.</summary>
    public async Task<(ListedSource? Found, ShellResult? Error)> FindAsync(string arg, CancellationToken ct)
    {
        if (arg.StartsWith('/'))
        {
            if (!CommandArgs.TryParsePath(Command, arg, out var path, out var pathError)) return (null, pathError);
            var read = await CommandArgs.ReadNoteAsync(Command, notes, path, ct);
            return read.IsError ? (null, read) : (ListedSource.Of(path, read.Output), null);
        }

        var named = (await ListAsync(VaultPath.Root, ct))
            .Where(s => string.Equals(Path.GetFileNameWithoutExtension(s.Path.Name), arg, StringComparison.OrdinalIgnoreCase))
            .ToList();
        return named.Count switch
        {
            1 => (named[0], null),
            0 => (null, ShellResult.Error($"{Command}: there is no source named '{arg}'; curl ls lists them, or give its path")),
            _ => (null, ShellResult.Error($"{Command}: '{arg}' names {named.Count} sources; give one by its path:\n{Lines.Join(named.Select(n => n.Path.Value))}")),
        };
    }
}
