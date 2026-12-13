// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Providers;

/// <summary>
/// The key that seals the server's provider keys in the database (the providers admin design). From
/// <see cref="ProvidersOptions.SealingKey"/>, else <see cref="ProvidersOptions.SealingKeyFile"/>; it is never generated, so
/// without one <see cref="Present"/> is false and nothing is sealed. It is never stored in the database, logged or returned.
/// </summary>
public sealed class SealingKey(IOptions<KumbuOptions> options)
{
    private readonly byte[]? key = options.Value.Providers.ReadKey();

    public bool Present => key is not null;

    /// <summary>Names the key without revealing it, so a changed key is told from the one that sealed what is stored.</summary>
    public string? KeyId => key is null ? null : Convert.ToHexString(VaultCrypto.Derive(key, "kumbu/v1/providers-key-id", "instance"u8));

    /// <summary><paramref name="slot"/> is <c>key</c> or a capability id.</summary>
    public byte[] Seal(string connectionId, string slot, string secret) =>
        VaultCrypto.Seal(For(connectionId), Encoding.UTF8.GetBytes(secret), Context(connectionId, slot));

    /// <summary>The secret, or null when this key doesn't open the blob (another key, connection or slot).</summary>
    public string? Open(string connectionId, string slot, byte[] sealedBlob)
    {
        try
        {
            return Encoding.UTF8.GetString(VaultCrypto.Open(For(connectionId), sealedBlob, Context(connectionId, slot)));
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private byte[] For(string connectionId) =>
        key is null
            ? throw new InvalidOperationException("There is no sealing key.")
            : VaultCrypto.Derive(key, "kumbu/v1/providers", Encoding.UTF8.GetBytes(connectionId));

    private static string Context(string connectionId, string slot) => $"providers:{connectionId}:{slot}";
}
