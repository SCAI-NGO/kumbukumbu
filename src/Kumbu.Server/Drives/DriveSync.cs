// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Text.Json;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Drives;

/// <summary>What a check found on the server: the listing as it is now, the drive's it started from (<see cref="From"/>),
/// whether the two differ, the sync tokens to keep (<see cref="DriveSettings.SyncToken"/>), and the picks it didn't find
/// (<see cref="DriveSettings.Missing"/>).</summary>
internal sealed record DriveSyncResult(DriveListing Listing, DriveListing From, bool Changed, string? SyncToken, IReadOnlyList<string> Missing);

/// <summary>
/// Lists a drive's picked folders anew (the WebDAV drives design §5): by REPORT <c>sync-collection</c> with the token of
/// the last check, which says what changed since; where the server can't, by a walk of PROPFIND Depth 1 per folder,
/// never <c>Depth: infinity</c>. A pick's token is kept per pick, in <see cref="DriveSettings.SyncToken"/> as JSON.
/// Server paths become vault paths below the drive's name; a name that isn't a valid vault path is left out.
/// </summary>
internal static class DriveSync
{
    /// <summary>Files a listing holds at most, and folders a walk visits at most, in one check: a server that answers
    /// without end can't fill the memory. What is beyond is left out, and logged.</summary>
    public const int MaxFiles = 100_000, MaxFolders = 10_000;

    /// <summary>Characters of paths and ETags a listing holds at most, by the same reason: a hundred thousand files of
    /// long names would pass it, while each entry may be some 4 KB (<see cref="WebDavClient.MaxPathBytes"/>).</summary>
    public const long MaxChars = 32L * 1024 * 1024;

    /// <summary>Whether the server path <paramref name="path"/> is <paramref name="folder"/> or below it.</summary>
    public static bool IsBelow(string path, string folder) =>
        folder == "/" || path == folder || path.StartsWith(folder + "/", StringComparison.Ordinal);

    /// <summary>
    /// The drive's listing as the server has it now, for the picks of <paramref name="s"/> that are among
    /// <paramref name="only"/> (all where null); the other picks keep their part of the listing and their tokens, and
    /// what lies below no pick goes. A pick the server no longer has (renamed, removed) goes from the listing and is
    /// named in <see cref="DriveSyncResult.Missing"/>; the others go on. The listing holds at most <see cref="MaxFiles"/>
    /// files and <paramref name="maxChars"/> characters of paths and ETags (<see cref="MaxChars"/>). A
    /// <see cref="DriveException"/> as the server refused or couldn't be reached.
    /// </summary>
    public static async Task<DriveSyncResult> ListAsync(
        WebDavClient client, UnlockedVault v, DriveSettings s, IReadOnlyCollection<string>? only, long maxChars, ILogger log, CancellationToken ct)
    {
        var old = v.Drive!.Listing;
        var credentials = new DriveCredentials(s.Username, s.Password);
        var known = Tokens(s.SyncToken);
        var tokens = new Dictionary<string, string>(StringComparer.Ordinal);
        // The files by server path, those of picks not checked now as they were.
        var files = old.Files.Values.Where(f => s.Picks.Any(p => IsBelow(f.Path, p)) && only?.Any(p => IsBelow(f.Path, p)) != true)
            .ToDictionary(f => f.Path, StringComparer.Ordinal);
        var (capped, addressChecked) = (false, false);
        var missing = new List<string>();
        var chars = files.Values.Sum(Chars);

        // False where the listing is full, by its files or its characters.
        bool Add(DavEntry entry)
        {
            var file = File(entry);
            var known = files.TryGetValue(entry.Path, out var was);
            var grown = chars + Chars(file) - (known ? Chars(was!) : 0);
            if ((!known && files.Count >= MaxFiles) || grown > maxChars) return false;
            files[entry.Path] = file;
            chars = grown;
            return true;
        }

        void Clear(string folder)
        {
            foreach (var path in files.Keys.Where(p => IsBelow(p, folder)).ToList())
            {
                chars -= Chars(files[path]);
                files.Remove(path);
            }
        }

        foreach (var pick in s.Picks)
        {
            if (only is not null && !only.Contains(pick))
            {
                if (known.TryGetValue(pick, out var kept)) tokens[pick] = kept;
                if (s.Missing?.Contains(pick) == true) missing.Add(pick);
                continue;
            }

            var token = known.GetValueOrDefault(pick);
            var full = token is null;
            SyncResult? sync;
            try
            {
                sync = await client.SyncAsync(s.Address, credentials, pick, token, ct);
                // A token the server no longer takes: everything from the start.
                if (sync is null && token is not null)
                {
                    sync = await client.SyncAsync(s.Address, credentials, pick, null, ct);
                    full = true;
                }
            }
            catch (DriveException e) when (e.Code is DriveException.Gone or DriveException.TooLarge)
            {
                // The folder may be gone, or the server may answer a report it doesn't know so: the walk tells. An answer
                // too large to read is the whole pick at once; the walk reads it a folder at a time.
                sync = null;
            }

            if (sync is null)
            {
                Clear(pick);
                try
                {
                    capped |= await WalkAsync(client, s.Address, credentials, pick, Add, ct);
                }
                catch (DriveException e) when (e.Code == DriveException.Gone)
                {
                    // Only a pick under an address the server still has is missing; without the address itself, every
                    // pick would be, and the whole index would go over what may be a moment's misroute (§5).
                    if (!addressChecked)
                    {
                        await RequireAddressAsync(client, s.Address, credentials, ct);
                        addressChecked = true;
                    }

                    Clear(pick);
                    missing.Add(pick);
                }

                continue;
            }

            if (full) Clear(pick);
            foreach (var gone in sync.Removed) Clear(gone);
            foreach (var entry in sync.Changed.Where(e => !e.IsFolder)) capped |= !Add(entry);

            tokens[pick] = sync.Token;
        }

        if (capped) log.LogWarning("Drive {Vault}: the listing stopped at {Files} files, {Folders} folders or {Chars} characters", v.Id, MaxFiles, MaxFolders, maxChars);
        var listing = Listing(v, s.Picks, missing, files.Values);
        var changed = listing.Files.Count != old.Files.Count || listing.Folders.Count != old.Folders.Count
            || listing.Files.Any(f => old.Files.GetValueOrDefault(f.Key) != f.Value) || !listing.Folders.SetEquals(old.Folders);
        return new DriveSyncResult(changed ? listing : old, old, changed, tokens.Count == 0 ? null : JsonSerializer.Serialize(tokens), missing);
    }

    /// <summary>
    /// The listing a check found (<paramref name="found"/>, from <paramref name="from"/>) with what changed in the drive's
    /// listing meanwhile (<paramref name="now"/>) on top: a file a read found gone, or unpicked, stays out; a read's new
    /// ETag stays on a file the check found unchanged. Without this a check would put back what a read saw change after
    /// the server answered the check, and with the sync token stored no later check would bring it back. Where the check
    /// found a change of its own, its entry goes with its token: a later change comes with the next one.
    /// </summary>
    public static DriveListing Rebase(DriveListing found, DriveListing from, DriveListing now)
    {
        if (ReferenceEquals(now, from)) return found;
        var files = found.Files.ToBuilder();
        foreach (var path in from.Files.Keys.Where(p => !now.Files.ContainsKey(p))) files.Remove(path);
        foreach (var (path, file) in now.Files)
        {
            var before = from.Files.GetValueOrDefault(path);
            if (before is not null && before != file && files.TryGetValue(path, out var listed) && listed == before) files[path] = file;
        }

        return found with { Files = files.ToImmutable() };
    }

    /// <summary>The drive's address as a folder the server has; a <see cref="DriveException.Unreachable"/> where it isn't,
    /// so the check leaves the listing and the index as they were, as for a server out of reach.</summary>
    private static async Task RequireAddressAsync(WebDavClient client, Uri address, DriveCredentials credentials, CancellationToken ct)
    {
        try
        {
            await client.ProbeAsync(address, credentials, ct);
        }
        catch (DriveException e) when (e.Code == DriveException.NotWebDav)
        {
            throw new DriveException(DriveException.Unreachable, "The drive's address isn't a folder on its server right now, so its index stays as it was.");
        }
    }

    /// <summary>The vault path of the server path <paramref name="path"/>; null where it isn't a valid one.</summary>
    public static VaultPath? VaultPathOf(UnlockedVault v, string path) =>
        VaultPath.TryParse("/" + v.Name + (path == "/" ? "" : path), out var p) ? p : null;

    private static Dictionary<string, string> Tokens(string? stored)
    {
        if (stored is null) return new(StringComparer.Ordinal);
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, string>>(stored) is { } tokens ? new(tokens, StringComparer.Ordinal) : new(StringComparer.Ordinal);
        }
        catch (JsonException)
        {
            return new(StringComparer.Ordinal);
        }
    }

    private static long Chars(DriveFile f) => f.Path.Length + (f.ETag?.Length ?? 0);

    private static DriveFile File(DavEntry e) => new(e.Path, e.Size ?? 0, e.Modified, e.ETag, DriveFile.IsIndexable(e.Path));

    /// <summary>The files below <paramref name="pick"/> through <paramref name="add"/>, a folder at a time; true where it
    /// stopped at <see cref="MaxFolders"/> or <paramref name="add"/> found the listing full. Folders beyond those it will
    /// visit aren't kept waiting.</summary>
    private static async Task<bool> WalkAsync(
        WebDavClient client, Uri address, DriveCredentials credentials, string pick, Func<DavEntry, bool> add, CancellationToken ct)
    {
        var folders = new Queue<string>([pick]);
        var (walked, capped) = (0, false);
        while (folders.TryDequeue(out var folder))
        {
            walked++;
            IReadOnlyList<DavEntry> entries;
            try
            {
                entries = await client.ListAsync(address, credentials, folder, ct);
            }
            catch (DriveException e) when (e.Code == DriveException.Gone && folder != pick)
            {
                // Gone between its parent's answer and this one.
                continue;
            }

            foreach (var entry in entries)
            {
                if (!entry.IsFolder)
                {
                    if (!add(entry)) return true;
                }
                else if (walked + folders.Count < MaxFolders)
                {
                    folders.Enqueue(entry.Path);
                }
                else
                {
                    capped = true;
                }
            }
        }

        return capped;
    }

    /// <summary>The listing of <paramref name="files"/> by vault path, with the folders that hold them and those that lead
    /// to each pick the server has.</summary>
    private static DriveListing Listing(UnlockedVault v, IReadOnlyList<string> picks, IReadOnlyList<string> missing, IEnumerable<DriveFile> files)
    {
        var byPath = ImmutableDictionary.CreateBuilder<VaultPath, DriveFile>();
        var folders = ImmutableHashSet.CreateBuilder<VaultPath>();
        void AddFolders(string path)
        {
            for (var at = path.LastIndexOf('/'); at > 0; at = path.LastIndexOf('/', at - 1))
            {
                if (VaultPathOf(v, path[..at]) is not { } folder || !folders.Add(folder)) return;
            }
        }

        foreach (var file in files)
        {
            if (VaultPathOf(v, file.Path) is not { } path) continue;
            byPath[path] = file;
            AddFolders(file.Path);
        }

        foreach (var pick in picks.Where(p => p != "/" && !missing.Contains(p))) AddFolders(pick + "/");
        return new DriveListing(byPath.ToImmutable(), folders.ToImmutable());
    }
}
