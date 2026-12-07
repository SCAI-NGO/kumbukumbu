// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;

namespace Kumbu.Core.Notes;

/// <summary>
/// The vault's home note (ADR 0120), kept where Obsidian's Homepage plugin keeps it, so that a vault that has one in
/// Obsidian has it here too: <c>.obsidian/plugins/homepage/data.json</c>, whose <c>homepages["Main Homepage"]</c>
/// names the note. The web app reads and writes it; the server only keeps it a JSON object of a sensible size.
/// </summary>
public static class HomeNote
{
    /// <summary>The largest file written: the plugin's settings are a few hundred bytes.</summary>
    public const int MaxFileBytes = 64 * 1024;

    public const string TooLarge = "is larger than 64 KB, the limit for the vault's home note";

    public static bool Is(Paths.VaultPath path) => path.Segments is [_, ".obsidian", "plugins", "homepage", "data.json"];

    /// <summary>Why <paramref name="bytes"/> can't be the plugin's settings, or null: a JSON object, as the plugin reads it.</summary>
    public static string? Problem(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length > MaxFileBytes) return TooLarge;
        try
        {
            using var document = JsonDocument.Parse(bytes.ToArray());
            return document.RootElement.ValueKind == JsonValueKind.Object ? null : "isn't a JSON object, as Obsidian's Homepage plugin writes it";
        }
        catch (JsonException e)
        {
            return $"isn't JSON: {e.Message}";
        }
    }
}
