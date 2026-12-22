// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Sh;

/// <summary>
/// What the shell says of a drive's paths (the WebDAV drives design §6.2) without reading its files, each of which is a
/// request to its server: whether a path is a drive's, whether its listing holds a file, and the sentence for a path
/// outside the folders picked for it.
/// </summary>
public static class DrivePaths
{
    /// <summary>The drive <paramref name="path"/> is in; null for the root, a vault, or a path in a vault.</summary>
    public static async Task<VaultInfo?> DriveAsync(INoteReader notes, VaultPath path, CancellationToken ct) =>
        path.Vault is { } vault && await notes.VaultInfoAsync(vault, ct) is { Drive: true } info ? info : null;

    /// <summary>How <c>ls /</c> marks a drive; one its owner marked read-only or Not for AI takes no agent's changes.</summary>
    public static string Mark(VaultInfo drive) => $"drive, live from {drive.DriveHost ?? "its server"}, {(drive is { DriveTakesChanges: true, ReadOnly: false, NotForAi: false } ? "changes wait for your user's approval" : "read-only")}";

    /// <summary>The refusal of <paramref name="command"/>, which asks for what a vault keeps of its files, on a drive; null elsewhere.</summary>
    internal static async Task<ShellResult?> KeptAsync(string command, INoteReader notes, VaultPath path, CancellationToken ct) =>
        await DriveAsync(notes, path, ct) is not null ? Refusals.Of(command, Refusals.DriveReadOnly, Refusals.DriveKeepsForThePerson(path.Segments[0])) with { Kind = ShellErrorKind.Refused } : null;

    /// <summary>Whether a note is at <paramref name="path"/>: on a drive by its listing, which reads nothing from the server.</summary>
    public static async Task<bool> NoteExistsAsync(INoteReader notes, VaultPath path, CancellationToken ct) =>
        await DriveAsync(notes, path, ct) is not null
            ? path.IsNote && (await notes.ListNoteStampsAsync(path, ct)).Any(s => s.Path == path)
            : await notes.ReadAsync(path, ct) is not null;

    /// <summary>For a path of a drive below none of its picked folders (nor above one): why nothing is there, naming the
    /// picks; null otherwise.</summary>
    public static async Task<string?> OutsidePicksAsync(INoteReader notes, VaultPath path, CancellationToken ct)
    {
        if (path.Segments.Count < 2 || await DriveAsync(notes, path, ct) is not { DrivePicks: { } picks }) return null;
        var vault = path.Segments[0];
        var server = path.Value[(vault.Length + 1)..];
        if (picks.Any(p => IsBelow(server, p) || IsBelow(p, server))) return null;
        var named = string.Join(", ", picks.Order(StringComparer.Ordinal).Select(p => "/" + vault + p));
        return $"{path.Value} isn't in a folder picked for the drive {vault}, so Kumbu² doesn't list or read it. Picked: {named}.";
    }

    /// <summary>The refusal of <paramref name="command"/> on a path outside the drive's picks, or null.</summary>
    internal static async Task<ShellResult?> OutsideAsync(string command, INoteReader notes, VaultPath path, CancellationToken ct) =>
        await OutsidePicksAsync(notes, path, ct) is { } sentence ? ShellResult.Error($"{command}: {sentence}") with { Kind = ShellErrorKind.NotFound } : null;

    private static bool IsBelow(string path, string folder) =>
        folder == "/" || path == folder || path.StartsWith(folder + "/", StringComparison.Ordinal);
}
