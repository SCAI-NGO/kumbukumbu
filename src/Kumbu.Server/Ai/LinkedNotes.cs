// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Ai;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Ai;

/// <summary>A note linked from the one an action runs on (deepened AI actions spec §3): its path and version, the length of
/// its body, and why it can't go out: <c>not-for-ai</c>, or <c>ambiguous</c>, where the link could mean several notes and
/// <c>path</c> is the link as written.</summary>
public sealed record AiLinkedNoteView(string Path, string? Version, int Size, string? LeftOut);

/// <summary>What the studio shows before anything goes out: the notes linked, in the order of the note's text, and how many
/// of them, with how many characters in all, one run takes.</summary>
public sealed record AiLinksView(IReadOnlyList<AiLinkedNoteView> Notes, int MaxNotes, int MaxCharacters);

/// <summary>A linked note a run takes along, at the version it was listed at.</summary>
public sealed record AiLinkRef(string Path, string Version);

/// <summary>
/// The notes an action may take along as context (deepened AI actions spec §3): those the note's text itself links to or
/// embeds, in its own vault. Listed for the person first; a run names the ones chosen, and they are resolved, checked and
/// read here again, so nothing goes out that the list didn't say.
/// </summary>
internal static class LinkedNotes
{
    public const int MaxNotes = 10;
    public const int MaxCharacters = 100_000;

    public const string NotForAi = "not-for-ai";
    public const string Ambiguous = "ambiguous";

    public const string WithSelectionSentence = "An action on a selection takes no linked notes along.";
    public const string WithSharedPromptSentence = "A prompt others can change takes no linked notes along.";
    public const string OnDriveSentence = "On a drive, actions take no linked notes along.";
    public const string NotLinkedSentence = "This note doesn't link to all of the linked notes chosen. Choose them again under AI actions…";
    public const string NotForAiSentence = "A linked note is marked Not for AI.";
    public const string ChangedSentence = "A linked note changed meanwhile. Choose the linked notes again under AI actions…";
    public const string TooLongSentence = "This note and its linked notes are too long for an AI action together; leave some out.";
    public static readonly string TooMuchSentence = $"A run takes at most {MaxNotes} linked notes with {MaxCharacters} characters in all.";

    /// <summary>The note's links in its body's order, each target once: to one note, or to several it could mean. A link to a
    /// note that doesn't exist, that is hidden from the person, to a file or to the note itself is none.</summary>
    private static async Task<List<ResolvedLink>> OfAsync(INoteReader notes, StoredNote note, CancellationToken ct)
    {
        // Its properties aren't sent, so what they link to isn't either.
        var body = ActionPrompts.Split(note.Content).Frontmatter.Count(c => c == '\n');
        return [.. (await NoteLinks.OfAsync(notes, note.Path, note.Content, ct))
            .Where(l => l.Link.Line >= body && l.Link.Target.Trim().Length > 0)
            .Where(l => (l.Resolution.Kind == LinkKind.Ambiguous && l.Resolution.Candidates.Any(c => c.IsNote)) || (l.Resolution.Target is { IsNote: true } t && t != note.Path))
            .DistinctBy(l => l.Resolution.Target?.Value ?? l.Link.Target, StringComparer.Ordinal)];
    }

    public static async Task<AiLinksView> ListAsync(EncryptedNoteStore notes, StoredNote note, CancellationToken ct)
    {
        var list = new List<AiLinkedNoteView>();
        foreach (var link in await OfAsync(notes, note, ct))
        {
            if (link.Resolution.Target is not { } path) list.Add(new AiLinkedNoteView(link.Link.Target, null, 0, Ambiguous));
            // Gone in between.
            else if (await notes.GetAsync(path, ct) is { } linked)
            {
                list.Add(new AiLinkedNoteView(path.Value, linked.Version, ActionPrompts.Split(linked.Content).Body.Length, linked.NotForAi.Mine || linked.NotForAi.Owner ? NotForAi : null));
            }
        }

        return new AiLinksView(list, MaxNotes, MaxCharacters);
    }

    /// <summary>The notes a run named, each with the link it goes by in the note's text and its body as it goes out; refused
    /// whole if one isn't as it was listed.</summary>
    public static async Task<IReadOnlyList<LinkedNote>> ReadAsync(EncryptedNoteStore notes, StoredNote note, IReadOnlyList<AiLinkRef> chosen, CancellationToken ct)
    {
        if (chosen.Count > MaxNotes) throw ApiErrors.BadRequest(TooMuchSentence);
        if (chosen.Any(c => c?.Path is null) || chosen.DistinctBy(c => c.Path, StringComparer.Ordinal).Count() != chosen.Count) throw ApiErrors.BadRequest(NotLinkedSentence);
        var links = (await OfAsync(notes, note, ct)).Where(l => l.Resolution.Target is not null).ToDictionary(l => l.Resolution.Target!.Value, StringComparer.Ordinal);
        var read = new List<LinkedNote>();
        foreach (var (path, version) in chosen)
        {
            if (!links.TryGetValue(path, out var link)) throw ApiErrors.BadRequest(NotLinkedSentence);
            var linked = await notes.GetAsync(link.Resolution.Target!, ct);
            // On the very text that goes out, as for the note itself.
            if (linked is { NotForAi.Mine: true } or { NotForAi.Owner: true }) throw new ApiException(StatusCodes.Status403Forbidden, NotForAiSentence);
            if (linked is null || linked.Version != version) throw new ApiException(StatusCodes.Status409Conflict, ChangedSentence);
            read.Add(new LinkedNote(link.Link.Target.Trim(), ActionPrompts.Split(linked.Content).Body));
        }

        if (read.Sum(l => l.Body.Length) > MaxCharacters) throw ApiErrors.BadRequest(TooMuchSentence);
        return read;
    }
}
