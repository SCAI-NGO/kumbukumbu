// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;
using MongoDB.Bson;

namespace Kumbu.Server.Drives;

/// <summary>
/// The proof that a drive's file, as it is on the server now, is stored where Kumbu² can bring it back from (ADR 0209), and
/// the only thing <see cref="WebDavClient"/> replaces or deletes a file by. It carries the ETag that came with the content
/// kept, so no write can name another. Only the step that stores the content derives from it (a test holds that).
/// </summary>
public abstract class KeptVersion
{
    /// <summary>A write must begin within this from the moment it was kept. With <see cref="WebDavClient.KeptWrite"/>, the longest it may
    /// take, that stays below <see cref="KeptVersions.Busy"/>, for which the version can't be deleted.</summary>
    public static readonly TimeSpan Holds = TimeSpan.FromMinutes(5);

    private readonly long _since;
    private int _taken;

    /// <summary><paramref name="since"/>: a <see cref="Stopwatch"/>'s time from before it was stored.</summary>
    private protected KeptVersion(Uri address, string path, string etag, ObjectId id, long since)
    {
        _since = since;
        Address = address;
        Id = id;
        Path = path;
        ETag = WebDavClient.Strong(etag) ?? throw new ArgumentException("No write rests on such an ETag.", nameof(etag));
    }

    /// <summary>The kept version's id.</summary>
    public ObjectId Id { get; }

    /// <summary>The address of the drive it was kept from: no other drive's file is written by it.</summary>
    public Uri Address { get; }

    /// <summary>The ETag, for the one write this version allows: a second one could rest on a version deleted meanwhile, and so could
    /// one begun later than <see cref="Holds"/>.</summary>
    internal string Take()
    {
        if (Interlocked.Exchange(ref _taken, 1) != 0) throw new InvalidOperationException("One write goes by a kept version.");
        return Stopwatch.GetElapsedTime(_since) < Holds ? ETag : throw new InvalidOperationException("This version was kept too long ago to write by.");
    }

    public string Path { get; }

    public string ETag { get; }
}
