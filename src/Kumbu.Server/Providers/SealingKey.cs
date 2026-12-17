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

    /// <summary>Sealed for the connection as it is: its type and address (null for a type with a fixed one) are in the
    /// context, so a blob opens only while they are unchanged. <paramref name="slot"/> is <c>key</c> or a capability id.</summary>
    public byte[] Seal(string connectionId, string type, string? endpoint, string slot, string secret) =>
        VaultCrypto.Seal(For(connectionId), Encoding.UTF8.GetBytes(secret), Context(connectionId, type, endpoint, slot));

    /// <summary>The secret, or null when this key doesn't open the blob (another key, connection, type, address or slot).</summary>
    public string? Open(string connectionId, string type, string? endpoint, string slot, byte[] sealedBlob)
    {
        try
        {
            return Encoding.UTF8.GetString(VaultCrypto.Open(For(connectionId), sealedBlob, Context(connectionId, type, endpoint, slot)));
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    /// <summary>A MAC over the connection's type and address: what ties an endpoint to the address the admin gave where no
    /// sealed key does.</summary>
    public byte[] Bind(string connectionId, string type, string? endpoint) =>
        key is null
            ? throw new InvalidOperationException("There is no sealing key.")
            : HMACSHA256.HashData(VaultCrypto.Derive(key, "kumbu/v1/providers-binding", Encoding.UTF8.GetBytes(connectionId)), Encoding.UTF8.GetBytes(Context(connectionId, type, endpoint, "binding")));

    /// <summary>Whether <paramref name="binding"/> is <see cref="Bind"/>'s for the connection as it is now.</summary>
    public bool Binds(string connectionId, string type, string? endpoint, byte[]? binding) =>
        key is not null && binding is not null && CryptographicOperations.FixedTimeEquals(Bind(connectionId, type, endpoint), binding);

    private byte[] For(string connectionId) =>
        key is null
            ? throw new InvalidOperationException("There is no sealing key.")
            : VaultCrypto.Derive(key, "kumbu/v1/providers", Encoding.UTF8.GetBytes(connectionId));

    // The address, the one part that may hold a colon, comes last, and a type with one is no type the code knows: no two
    // connections share a context.
    private static string Context(string connectionId, string type, string? endpoint, string slot) => $"providers:{connectionId}:{type}:{slot}:{endpoint}";
}
