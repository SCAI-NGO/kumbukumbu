// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Crypto;

namespace Kumbu.Server.Curl;

/// <summary>
/// The server's curl key (named sources and curl design §3.2, §7), which seals the people's fetch log entries without a
/// vault and the sources they confirmed, and opens the 0.8.0 preview's fetch sites until they move under their person's
/// fetch key (fetch keys at rest design §4). From <see cref="CurlOptions.Key"/>, else <see cref="CurlOptions.KeyFile"/>, else made once
/// at <see cref="CurlOptions.KeyPath"/> (mode 0600) and kept; only while curl is on. It is never stored in the database,
/// logged or returned.
/// </summary>
public sealed class CurlKey
{
    private const string Label = "kumbu/v1/fetch-sites";
    private const string LogLabel = "kumbu/v1/fetch-log";
    private const string ConfirmationLabel = "kumbu/v1/source-confirmations";
    private const string ShownLabel = "kumbu/v1/fetch-shown";

    private readonly byte[]? key;

    public CurlKey(CurlOptions options, ILogger<CurlKey> log)
    {
        if (!options.Enabled) return;
        key = options.ReadKey() ?? LoadOrMake(options.KeyPath, log);
    }

    /// <summary>The key of one person's sites as the 0.8.0 preview sealed them: derived from the curl key, with her id as salt.</summary>
    public byte[] ForUser(string userId) =>
        key is null ? throw new InvalidOperationException("Curl is off.") : Derive(key, userId);

    internal static byte[] Derive(byte[] key, string userId) => VaultCrypto.Derive(key, Label, System.Text.Encoding.UTF8.GetBytes(userId));

    /// <summary>The key of her fetch log entries that belong to no vault (<see cref="FetchLog"/>): derived as
    /// <see cref="ForUser"/>, for another purpose.</summary>
    public byte[] ForLog(string userId) =>
        key is null ? throw new InvalidOperationException("Curl is off.") : VaultCrypto.Derive(key, LogLabel, System.Text.Encoding.UTF8.GetBytes(userId));

    /// <summary>The key that names the sources she confirmed (<see cref="SourceConfirmations"/>): derived as
    /// <see cref="ForUser"/>, for another purpose.</summary>
    public byte[] ForConfirmations(string userId) =>
        key is null ? throw new InvalidOperationException("Curl is off.") : VaultCrypto.Derive(key, ConfirmationLabel, System.Text.Encoding.UTF8.GetBytes(userId));

    /// <summary>The key that tags the public keys her apps showed themselves (<see cref="FetchKeys"/>, ADR 0155): derived as
    /// <see cref="ForUser"/>, for another purpose.</summary>
    public byte[] ForShownKeys(string userId) =>
        key is null ? throw new InvalidOperationException("Curl is off.") : VaultCrypto.Derive(key, ShownLabel, System.Text.Encoding.UTF8.GetBytes(userId));

    private static byte[] LoadOrMake(string path, ILogger log)
    {
        var made = RandomNumberGenerator.GetBytes(32);
        var dir = System.IO.Path.GetDirectoryName(System.IO.Path.GetFullPath(path))!;
        Directory.CreateDirectory(dir);
        // Written whole to a file of its own, mode 0600 from its creation, then moved into place without overwriting: a
        // crash leaves no half-written key at the path, and a second start that loses the race reads what the first made.
        var temp = System.IO.Path.Combine(dir, $".curl-{Guid.NewGuid():N}.tmp");
        try
        {
            var create = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows()) create.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            using (var file = new FileStream(temp, create))
            {
                file.Write(System.Text.Encoding.ASCII.GetBytes(Convert.ToBase64String(made)));
            }

            File.Move(temp, path, overwrite: false);
        }
        catch (IOException) when (File.Exists(path))
        {
            File.Delete(temp);
            return Read(path);
        }
        catch
        {
            File.Delete(temp);
            throw;
        }

        log.LogInformation("Made the curl key at {Path}; back it up apart from the database, never with its backups", path);
        return made;
    }

    private static byte[] Read(string path)
    {
        try
        {
            return CurlOptions.ParseKey(File.ReadAllText(path));
        }
        catch (FormatException)
        {
            // The path, never what the file holds.
            throw new InvalidOperationException($"The curl key file {path} doesn't hold 32 bytes in base64");
        }
    }
}
