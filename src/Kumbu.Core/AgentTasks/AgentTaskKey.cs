// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;

namespace Kumbu.Core.AgentTasks;

/// <summary>
/// An agent task's key (ADR 0168): eight letters, stored as <c>KXRTMPQA</c> and shown as <c>KXRT-MPQA</c>. The alphabet is
/// Crockford's letters, without digits: no I, L or O (they read as 1 and 0) and no U (so that no rude word spells itself),
/// 22 letters, all on a keyboard's three letter rows. 22⁸ ≈ 5.5 × 10¹⁰ keys.
/// </summary>
public static class AgentTaskKey
{
    public const string Alphabet = "ABCDEFGHJKMNPQRSTVWXYZ";
    public const int Length = 8;

    /// <summary>A new key, drawn at random.</summary>
    public static string New() => string.Create(Length, 0, (chars, _) =>
    {
        for (var i = 0; i < chars.Length; i++) chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];
    });

    /// <summary>The key as it is shown and read aloud: <c>KXRT-MPQA</c>.</summary>
    public static string Show(string key) => $"{key[..4]}-{key[4..]}";

    /// <summary>The key in <paramref name="text"/> as it is stored, read as people copy it from a chat: any case, with or
    /// without the hyphen (or a space) in the middle; null when it isn't one.</summary>
    public static string? Parse(string? text)
    {
        if (text is null) return null;
        var key = text.Trim().ToUpperInvariant();
        if (key.Length == Length + 1 && key[4] is '-' or ' ') key = key.Remove(4, 1);
        return key.Length == Length && key.All(c => Alphabet.Contains(c)) ? key : null;
    }
}
