// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Server.Accounts;
using Microsoft.AspNetCore.WebUtilities;

namespace Kumbu.Server.Publishing;

/// <summary>
/// A publication's reader password (ADR 0128). The owner chooses it; Argon2id makes its lock, which the reader slot
/// keeps, sealed under the code's reader key, so the database alone never shows it. A reader who gives it gets a proof
/// in her reader cookie, derived from the lock and the code, so that reading again runs no Argon2: a new password
/// makes a new lock, and every proof of the old one stops opening the copy.
/// </summary>
internal static class ReaderPasswords
{
    public const int MinLength = 8;
    public const int MaxLength = 256;
    private const string ProofLabel = "kumbu/v1/publication-reader-proof";

    /// <summary>Why <paramref name="password"/> can't be a reader password, or null if it can.</summary>
    public static string? Refusal(string password) =>
        string.IsNullOrWhiteSpace(password) || password.Length < MinLength ? $"a reader password has at least {MinLength} characters"
        : password.Length > MaxLength ? $"a reader password has at most {MaxLength} characters"
        : null;

    public static async Task<ReaderLock> LockAsync(Argon2Kdf kdf, string password, CancellationToken ct)
    {
        var salt = RandomNumberGenerator.GetBytes(Argon2Kdf.SaltBytes);
        return new ReaderLock(salt, await kdf.DeriveAsync(password, salt, ct));
    }

    public static async Task<bool> OpensAsync(Argon2Kdf kdf, ReaderLock readerLock, string password, CancellationToken ct)
    {
        // Past the limit it can't be the password; no Argon2 is spent on it.
        if (password.Length > MaxLength) return false;
        var derived = await kdf.DeriveAsync(password, readerLock.Salt, ct);
        try
        {
            return CryptographicOperations.FixedTimeEquals(derived, readerLock.Hash);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(derived);
        }
    }

    /// <summary>What the reader cookie carries after the password was given: 32 bytes, base64url.</summary>
    public static string Proof(ReaderLock readerLock, string code)
    {
        Span<byte> proof = stackalloc byte[32];
        HKDF.DeriveKey(HashAlgorithmName.SHA256, readerLock.Hash, proof, Encoding.UTF8.GetBytes(code), Encoding.UTF8.GetBytes(ProofLabel));
        return WebEncoders.Base64UrlEncode(proof);
    }

    public static bool Proves(ReaderLock readerLock, string code, string? proof) =>
        proof is not null && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Proof(readerLock, code)), Encoding.ASCII.GetBytes(proof));
}
