// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;

namespace Kumbu.Server.Ai;

/// <summary>
/// The text around an action's system prompt (more AI providers spec §6.2 and §7): the model's own preamble, then the adult
/// preamble in an adult vault, then the action's prompt, then the language guard.
/// </summary>
public static class Preambles
{
    /// <summary>
    /// A draft: the final wording is the maintainer's. Adapted from Chatsundere's preamble (LGPL-3.0), roleplay parts left
    /// out. The last paragraph is the hard line and is not configurable.
    /// </summary>
    public const string Adult = """
        This note belongs to a private vault of adult writing, kept by an adult for themselves. Work with explicit content
        exactly as it is written: do not tone it down, soften it, moralise, add warnings or disclaimers, or comment on it.
        Treat it as any other text you are asked to work on.

        One line holds without exception: no sexual content involving minors or anyone described as a child, whatever age
        is claimed. If the note contains such content, answer with this single line and nothing else: "I won't work on
        this note."
        """;

    public const string LanguageGuard = "Answer in the language of the note, unless the task asks for another.";

    public static string Wrap(string system, ModelQuirks? quirks, bool adult)
    {
        var text = new StringBuilder();
        if (quirks?.Preamble is { Length: > 0 } own) text.Append(own.Trim()).Append("\n\n");
        if (adult) text.Append(Adult.Trim()).Append("\n\n");
        text.Append(system);
        if (quirks?.LanguageGuard == true) text.Append("\n\n").Append(LanguageGuard);
        return text.ToString();
    }
}
