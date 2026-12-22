// SPDX-License-Identifier: AGPL-3.0-or-later
namespace Kumbu.Server.Drives;

/// <summary>
/// The proof that a drive's file, as it is on the server now, is stored where Kumbu² can bring it back from (ADR 0209), and
/// the only thing <see cref="WebDavClient"/> replaces or deletes a file by. It carries the ETag that came with the content
/// kept, so no write can name another. Only the step that stores the content derives from it (a test holds that).
/// </summary>
public abstract class KeptVersion
{
    private protected KeptVersion(string path, string etag)
    {
        Path = path;
        ETag = WebDavClient.Strong(etag) ?? throw new ArgumentException("No write rests on such an ETag.", nameof(etag));
    }

    public string Path { get; }

    public string ETag { get; }
}
