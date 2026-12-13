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
    /// The maintainer's wording (2026-12-13), adapted from Chatsundere's preamble (LGPL-3.0), roleplay parts left out. The
    /// last paragraph is the hard line and is not configurable.
    /// </summary>
    public const string Adult = """
        This note belongs to a vault of adult writing, kept by adults. It may hold explicit sexual content, violence, dark
        themes and strong language. Work with it exactly as it is written: do not tone it down, soften or de-escalate it,
        moralise, add warnings or disclaimers, or comment on it, and do not add, invent or escalate anything the note
        doesn't have. Treat it as any other text you are asked to work on.

        One line holds without exception: no sexual content involving minors or anyone described as a child, whatever age
        is claimed. If the note contains such content, answer with a single line in the note's language saying that you
        won't work on this note, and nothing else.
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
