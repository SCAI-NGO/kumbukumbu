// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Buffers.Binary;
using System.Buffers.Text;
using System.Collections.Concurrent;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Crypto;

namespace Kumbu.Server.Accounts;

public enum ChallengeOutcome
{
    Solved,

    /// <summary>Answered sooner than a person fills in the form: a script.</summary>
    TooSoon,

    /// <summary>Not one of ours, expired, used before, or the work not done.</summary>
    Failed,
}

/// <summary>
/// The access request form's human check (access requests design §3; ADR 0093): a proof of work, as ALTCHA does it, that the
/// browser computes while the person types. The server hands out a challenge, 16 random bytes and the time, signed with a
/// key from the <see cref="ServerSecret"/>, so it keeps nothing until one comes back. The answer is a number
/// <c>n</c> such that SHA-256 of <c>"{challenge}:{n}"</c> starts with <see cref="Difficulty"/> zero bits: about 2^16
/// hashes, a second or two in a browser, and the same for every request a script would send. A challenge is good for
/// <see cref="Lifetime"/>, once, and not before <see cref="MinAge"/>: nobody fills in the form faster. No third party
/// is asked, so the page loads nothing from elsewhere.
/// </summary>
public sealed class AccessChallenges(ServerSecret secret, TimeProvider time)
{
    public const int Difficulty = 16;

    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(20);

    public static readonly TimeSpan MinAge = TimeSpan.FromSeconds(3);

    private const string KeyLabel = "kumbu/v1/access-request-challenge";
    private const int SaltBytes = 16;
    private const int PayloadBytes = SaltBytes + sizeof(long);
    private const int MaxNonceLength = 12;

    /// <summary>Challenges answered, by salt, until they expire: each counts once.</summary>
    private readonly ConcurrentDictionary<string, DateTimeOffset> _spent = new(StringComparer.Ordinal);

    /// <summary>A new challenge: <c>{payload}.{mac}</c>, both Base64Url.</summary>
    public async Task<string> IssueAsync(CancellationToken ct)
    {
        var payload = new byte[PayloadBytes];
        RandomNumberGenerator.Fill(payload.AsSpan(0, SaltBytes));
        BinaryPrimitives.WriteInt64BigEndian(payload.AsSpan(SaltBytes), time.GetUtcNow().ToUnixTimeMilliseconds());
        return $"{Base64Url.EncodeToString(payload)}.{Base64Url.EncodeToString(VaultCrypto.Mac(await KeyAsync(ct), payload))}";
    }

    /// <summary>Checks an answer; a challenge that is ours and in date is spent by it, solved or not.</summary>
    public async Task<ChallengeOutcome> CheckAsync(string challenge, string nonce, CancellationToken ct)
    {
        if (nonce.Length is 0 or > MaxNonceLength || !nonce.All(char.IsAsciiDigit)) return ChallengeOutcome.Failed;
        var key = await KeyAsync(ct);
        var dot = challenge.IndexOf('.');
        if (dot < 0 || !Base64Url.IsValid(challenge.AsSpan(0, dot)) || !Base64Url.IsValid(challenge.AsSpan(dot + 1))) return ChallengeOutcome.Failed;
        var payload = Base64Url.DecodeFromChars(challenge.AsSpan(0, dot));
        var mac = Base64Url.DecodeFromChars(challenge.AsSpan(dot + 1));
        if (payload.Length != PayloadBytes || !CryptographicOperations.FixedTimeEquals(mac, VaultCrypto.Mac(key, payload))) return ChallengeOutcome.Failed;

        var issued = DateTimeOffset.FromUnixTimeMilliseconds(BinaryPrimitives.ReadInt64BigEndian(payload.AsSpan(SaltBytes)));
        var now = time.GetUtcNow();
        if (now - issued > Lifetime) return ChallengeOutcome.Failed;
        if (now - issued < MinAge) return ChallengeOutcome.TooSoon;

        Sweep(now);
        if (!_spent.TryAdd(Convert.ToHexString(payload, 0, SaltBytes), issued + Lifetime)) return ChallengeOutcome.Failed;
        return LeadingZeroBits(SHA256.HashData(Encoding.ASCII.GetBytes($"{challenge}:{nonce}"))) >= Difficulty ? ChallengeOutcome.Solved : ChallengeOutcome.Failed;
    }

    internal static int LeadingZeroBits(ReadOnlySpan<byte> hash)
    {
        var bits = 0;
        foreach (var b in hash)
        {
            if (b == 0)
            {
                bits += 8;
                continue;
            }

            return bits + BitOperations.LeadingZeroCount((uint)b) - 24;
        }

        return bits;
    }

    private void Sweep(DateTimeOffset now)
    {
        foreach (var (salt, until) in _spent)
        {
            if (until < now) _spent.TryRemove(salt, out _);
        }
    }

    private Task<byte[]> KeyAsync(CancellationToken ct) => secret.KeyAsync(KeyLabel, ct);
}
