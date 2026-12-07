// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;

namespace Kumbu.Core.Filters;

/// <summary>A filter and where it is: a built-in's <see cref="Path"/> is null and its <see cref="Name"/> its name; a
/// vault filter's name is its path.</summary>
public sealed record ListedFilter(string Name, VaultPath? Path, FilterScript Script)
{
    public bool IsBuiltin => Path is null;
}

/// <summary>The filters the server ships (import filters spec §6), read from the assembly once.</summary>
public static class BuiltinFilters
{
    private const string Prefix = "Kumbu.Core.Filters.Builtin/";

    public static IReadOnlyList<ListedFilter> All { get; } = Load();

    public static ListedFilter? Find(string name) => All.FirstOrDefault(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase));

    private static List<ListedFilter> Load()
    {
        var assembly = typeof(BuiltinFilters).Assembly;
        return [.. assembly.GetManifestResourceNames()
            .Where(r => r.StartsWith(Prefix, StringComparison.Ordinal) && r.EndsWith(".py", StringComparison.Ordinal))
            .Order(StringComparer.Ordinal)
            .Select(r =>
            {
                using var reader = new StreamReader(assembly.GetManifestResourceStream(r)!);
                return new ListedFilter(r[Prefix.Length..^3], null, FilterScript.Read(reader.ReadToEnd()));
            })];
    }
}

/// <summary>The filters the caller can read, found as named sources are (<see cref="Curl.Sources"/>): the built-ins, then the
/// <c>.py</c> files below a path that say they are a filter, outside the archive, in path order. A filter is named by a
/// built-in's name, by a path, or by the file name of exactly one listed vault filter, ignoring case; a built-in's name
/// always means the built-in, so a shared vault can't put its own code under it (spec §3, 7).</summary>
public sealed class Filters(INoteReader notes, string command)
{
    public async Task<IReadOnlyList<ListedFilter>> ListAsync(VaultPath scope, CancellationToken ct)
    {
        var found = new List<ListedFilter>();
        foreach (var file in await StoreAttachments.FilesUnderAsync(notes, scope, ct))
        {
            if (!file.Path.Name.EndsWith(".py", StringComparison.OrdinalIgnoreCase) || ArchiveFolder.Contains(file.Path)) continue;
            if (await ReadAsync(file.Path, ct) is not { } script || !script.IsMarked) continue;
            found.Add(new ListedFilter(file.Path.Value, file.Path, script));
        }

        return [.. BuiltinFilters.All, .. found.OrderBy(f => f.Name, TextOrder.Default)];
    }

    public async Task<(ListedFilter? Found, ShellResult? Error)> FindAsync(string arg, CancellationToken ct)
    {
        if (arg.StartsWith('/'))
        {
            if (!CommandArgs.TryParsePath(command, arg, out var path, out var pathError)) return (null, pathError);
            if (!path.Name.EndsWith(".py", StringComparison.OrdinalIgnoreCase)) return (null, ShellResult.Error($"{command}: {path.Value} is no filter; a filter is a .py file"));
            if (await StoreAttachments.GetAsync(notes, path, ct) is null) return (null, ShellResult.Error($"{command}: there is no file {path.Value}") with { Kind = ShellErrorKind.NotFound });
            return await ReadAsync(path, ct) is { } script
                ? (new ListedFilter(path.Value, path, script), null)
                : (null, ShellResult.Error($"{command}: {path.Value} can't be read as a filter: not UTF-8 text, or larger than {FilterScript.MaxCodeBytes / 1024} KB"));
        }

        if (BuiltinFilters.Find(arg) is { } builtin) return (builtin, null);
        var named = (await ListAsync(VaultPath.Root, ct))
            .Where(f => !f.IsBuiltin && string.Equals(System.IO.Path.GetFileNameWithoutExtension(f.Path!.Name), arg, StringComparison.OrdinalIgnoreCase))
            .ToList();
        return named.Count switch
        {
            1 => (named[0], null),
            0 => (null, ShellResult.Error($"{command}: there is no filter named '{arg}'; filter ls lists them, or give its path") with { Kind = ShellErrorKind.NotFound }),
            _ => (null, ShellResult.Error($"{command}: '{arg}' names {named.Count} filters; give one by its path:\n{Lines.Join(named.Select(n => n.Name))}")),
        };
    }

    private async Task<FilterScript?> ReadAsync(VaultPath path, CancellationToken ct)
    {
        if (await StoreAttachments.GetAsync(notes, path, ct) is not { } file) return null;
        var state = file.Current;
        if (state.Size > FilterScript.MaxCodeBytes || state.MediaType != AttachmentFormat.TextMediaType) return null;
        return await StoreAttachments.ReadBytesAsync(notes, path, state, ct) is { } bytes ? FilterScript.Read(StoreAttachments.Text(bytes)) : null;
    }
}
