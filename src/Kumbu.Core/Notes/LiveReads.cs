// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>
/// Reads several files of drives live, for what lists them from the index (search's excerpts, backlinks' lines; the WebDAV
/// drives design §6.2, §6.3). Per drive the first file is read alone, the rest at most <see cref="PerDrive"/> at a time;
/// once a read fails for the whole drive (<see cref="LiveReadException.WholeDrive"/>), its other files are given up
/// unread. Because: every read may wait out the drive's 10-second timeout, and a call should wait for one failure per
/// drive, not one per file.
/// </summary>
public static class LiveReads
{
    /// <summary>Reads of one drive at once, as its indexer's.</summary>
    public const int PerDrive = 2;

    /// <summary>The text of each of <paramref name="paths"/> (null for a file the drive no longer has), and those that
    /// couldn't be read or were given up, each with why (<see cref="LiveReadException.Why"/>).</summary>
    public static async Task<(IReadOnlyDictionary<VaultPath, string?> Texts, IReadOnlyDictionary<VaultPath, string> Unavailable)> ReadAsync(
        INoteReader notes, IEnumerable<VaultPath> paths, CancellationToken ct)
    {
        var texts = new ConcurrentDictionary<VaultPath, string?>();
        var unavailable = new ConcurrentDictionary<VaultPath, string>();
        await Task.WhenAll(paths.Distinct().GroupBy(p => p.Vault).Select(g => DriveAsync([.. g])));
        return (texts, unavailable);

        async Task DriveAsync(List<VaultPath> files)
        {
            var down = await ReadAsync(files[0], ct);
            await Parallel.ForEachAsync(files.Skip(1), new ParallelOptions { MaxDegreeOfParallelism = PerDrive, CancellationToken = ct }, async (path, token) =>
            {
                if (down is { } why) unavailable[path] = why;
                else down = await ReadAsync(path, token);
            });
        }

        // Why the whole drive failed; null while it answers.
        async Task<string?> ReadAsync(VaultPath path, CancellationToken token)
        {
            try
            {
                texts[path] = await notes.ReadAsync(path, token);
                return null;
            }
            catch (LiveReadException e)
            {
                unavailable[path] = e.Why;
                return e.WholeDrive ? e.Why : null;
            }
        }
    }
}
