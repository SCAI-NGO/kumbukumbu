// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Board;

namespace Kumbu.Core.Ai;

/// <summary>
/// A custom prompt (AI actions spec §6, ADR 0181): a note in <c>Prompts/</c>, its body the prompt, its frontmatter's
/// <c>mode</c> (replace, insert, new, show; default new) and <c>level</c> (quick, balanced, thorough; default balanced).
/// No parameters. <see cref="Problem"/> says why a prompt can't run.
/// </summary>
public sealed record CustomPrompt(string Text, AiMode Mode, string Level, string? Problem)
{
    public const int MaxText = 20_000;

    public static readonly IReadOnlyList<string> Levels = ["quick", "balanced", "thorough"];

    public static CustomPrompt Parse(string content)
    {
        var values = Frontmatter.Read(content).Values;
        var text = ActionPrompts.Split(content).Body.Trim();
        var mode = values.GetValueOrDefault("mode")?.ToString()?.Trim().ToLowerInvariant() ?? "new";
        var level = values.GetValueOrDefault("level")?.ToString()?.Trim().ToLowerInvariant() ?? "balanced";
        return Make(text, mode, level);
    }

    /// <summary>A prompt from its parts, as the editor sends one to run unsaved.</summary>
    public static CustomPrompt Make(string text, string mode, string level)
    {
        var parsed = ParseMode(mode);
        var problem = parsed is null ? $"Unknown mode '{mode}': replace, insert, new or show."
            : !Levels.Contains(level) ? $"Unknown level '{level}': quick, balanced or thorough."
            : text.Length == 0 ? "The prompt is empty."
            : text.Length > MaxText ? $"A prompt is at most {MaxText} characters."
            : null;
        return new CustomPrompt(text, parsed ?? AiMode.New, Levels.Contains(level) ? level : "balanced", problem);
    }

    private static AiMode? ParseMode(string mode) => mode switch
    {
        "replace" => AiMode.Replace,
        "insert" => AiMode.Insert,
        "new" => AiMode.New,
        "show" => AiMode.Show,
        _ => null,
    };
}
