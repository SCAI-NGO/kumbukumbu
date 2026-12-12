// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;

namespace Kumbu.Server.Ai;

/// <summary>
/// Removes <c>&lt;think&gt;…&lt;/think&gt;</c> from an answer as it streams (the <c>stripThink</c> quirk): text is held back only
/// while it could be the start of a tag, so the rest streams on at once.
/// </summary>
public sealed class ThinkStripper
{
    private const string Open = "<think>";
    private const string Close = "</think>";

    private readonly StringBuilder _pending = new();
    private bool _inside;

    /// <summary>The part of <paramref name="chunk"/> to show now.</summary>
    public string Push(string chunk)
    {
        _pending.Append(chunk);
        var shown = new StringBuilder();
        while (true)
        {
            var text = _pending.ToString();
            var tag = _inside ? Close : Open;
            var at = text.IndexOf(tag, StringComparison.Ordinal);
            if (at >= 0)
            {
                if (!_inside) shown.Append(text[..at]);
                _pending.Clear().Append(text[(at + tag.Length)..]);
                _inside = !_inside;
                continue;
            }

            // Keep back only a tail that could still become the tag.
            var keep = 0;
            for (var n = Math.Min(tag.Length - 1, text.Length); n > 0; n--)
            {
                if (tag.StartsWith(text[^n..], StringComparison.Ordinal)) { keep = n; break; }
            }

            if (!_inside) shown.Append(text[..^keep]);
            _pending.Clear().Append(text[^keep..]);
            return shown.ToString();
        }
    }

    /// <summary>What is left at the end: held-back text outside a tag; nothing of an unclosed one.</summary>
    public string Flush()
    {
        var rest = _inside ? "" : _pending.ToString();
        _pending.Clear();
        return rest;
    }
}
