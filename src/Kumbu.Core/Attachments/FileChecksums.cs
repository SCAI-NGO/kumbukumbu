// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;

namespace Kumbu.Core.Attachments;

/// <summary>
/// SHA-1 and MD5 of a file's bytes, lower-case hex, for WebDAV clients that compare files by them (ADR 0098: rclone's
/// <c>vendor = owncloud</c>). For interoperability only: nothing in Kumbu² decides anything by them.
/// </summary>
public static class FileChecksums
{
    public static (string Sha1, string Md5) Of(ReadOnlySpan<byte> bytes) =>
        (Convert.ToHexStringLower(SHA1.HashData(bytes)), Convert.ToHexStringLower(MD5.HashData(bytes)));

    /// <summary>Both, over bytes that arrive in parts.</summary>
    public sealed class Incremental : IDisposable
    {
        private readonly IncrementalHash _sha1 = IncrementalHash.CreateHash(HashAlgorithmName.SHA1);
        private readonly IncrementalHash _md5 = IncrementalHash.CreateHash(HashAlgorithmName.MD5);

        public void Append(ReadOnlySpan<byte> bytes)
        {
            _sha1.AppendData(bytes);
            _md5.AppendData(bytes);
        }

        public string Sha1 => Convert.ToHexStringLower(_sha1.GetCurrentHash());

        public string Md5 => Convert.ToHexStringLower(_md5.GetCurrentHash());

        public void Dispose()
        {
            _sha1.Dispose();
            _md5.Dispose();
        }
    }
}
