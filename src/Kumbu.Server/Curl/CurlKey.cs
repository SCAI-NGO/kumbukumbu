// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Crypto;

namespace Kumbu.Server.Curl;

/// <summary>
/// The server's curl key (named sources and curl design §3.2), which seals the people's fetch sites. From
/// <see cref="CurlOptions.Key"/>, else <see cref="CurlOptions.KeyFile"/>, else made once at <see cref="CurlOptions.KeyPath"/>
/// (mode 0600) and kept; only while curl is on. It is never stored in the database, logged or returned.
/// </summary>
public sealed class CurlKey
{
    private const string Label = "kumbu/v1/fetch-sites";

    private readonly byte[]? key;

    public CurlKey(CurlOptions options, ILogger<CurlKey> log)
    {
        if (!options.Enabled) return;
        key = options.ReadKey() ?? LoadOrMake(options.KeyPath, log);
    }

    /// <summary>The key of one person's sites: derived from the curl key, with her id as salt.</summary>
    public byte[] ForUser(string userId) =>
        key is null ? throw new InvalidOperationException("Curl is off.") : Derive(key, userId);

    internal static byte[] Derive(byte[] key, string userId) => VaultCrypto.Derive(key, Label, System.Text.Encoding.UTF8.GetBytes(userId));

    private static byte[] LoadOrMake(string path, ILogger log)
    {
        var made = RandomNumberGenerator.GetBytes(32);
        try
        {
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(path))!);
            // CreateNew with the mode set at creation: never readable by others, not even briefly, and a second start
            // (or a second server on the volume) that loses the race reads what the first wrote.
            var create = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows()) create.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using var file = new FileStream(path, create);
            file.Write(System.Text.Encoding.ASCII.GetBytes(Convert.ToBase64String(made)));
            log.LogInformation("Made the curl key at {Path}; keep it with the backups of the sites it seals", path);
            return made;
        }
        catch (IOException) when (File.Exists(path))
        {
            return CurlOptions.ParseKey(File.ReadAllText(path));
        }
    }
}
