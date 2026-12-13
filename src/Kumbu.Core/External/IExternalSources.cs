// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;

namespace Kumbu.Core.External;

/// <summary>A language a search row's item has: its title there and the source's short description, if any.</summary>
public sealed record ExternalLanguage(string Language, string Title, string? Description);

/// <summary>One item found (or one page without an item), in her languages first; <see cref="Already"/> is the path of
/// its note already in the vault of the folder searched for.</summary>
public sealed record ExternalRow(string? Item, IReadOnlyList<ExternalLanguage> Languages, bool Disambiguation, string? Already);

/// <summary>What became of one input of an add, or one note of an update: the note's path, and a sentence when nothing
/// was written (the path then names the note already there, if any), with its code where it has one (<c>rate_limited</c>).
/// <see cref="Unchanged"/>: an update found nothing newer and wrote nothing. <see cref="Proposal"/>: an agent's change in
/// a shared vault, fetched and waiting for its person's approval in that proposal (ADR 0171), nothing written yet.
/// <see cref="Images"/>: the Commons pictures the note keeps stored; <see cref="ImagesLeft"/>: those that stay links;
/// <see cref="OutOfSpace"/>: some of them did because the vault owner's storage was full.</summary>
public sealed record ExternalOutcome(
    string Input, string? Path, string? Refusal, bool Unchanged = false, string? Code = null, string? Proposal = null,
    int Images = 0, int ImagesLeft = 0, bool OutOfSpace = false);

/// <summary>Why nothing was asked or written: a folder of no vault of hers, a vault she may not write, a source switched
/// off, the agents' limit reached, the source away.</summary>
public sealed class ExternalRefusal(string sentence, ShellErrorKind kind, string? code = null) : Exception(sentence)
{
    public ShellErrorKind Kind { get; } = kind;

    public string? Code { get; } = code;
}

/// <summary>
/// External notes for <c>sh external</c> (external notes design §7), for the caller of the request: the sources the
/// server offers and what they do. Paths are in the caller's view. Every method throws <see cref="ExternalRefusal"/> for
/// what it refuses.
/// </summary>
public interface IExternalSources
{
    /// <summary>The sources the server offers now (<c>wikipedia</c>), none while switched off.</summary>
    IReadOnlyList<string> Offered { get; }

    /// <summary>Searches <paramref name="source"/> in each of her languages; with <paramref name="folder"/>, each row names
    /// its note already in that folder's vault.</summary>
    Task<IReadOnlyList<ExternalRow>> SearchAsync(string source, string words, string? folder, CancellationToken ct);

    /// <summary>Adds each input (a link, an id or a title) of <paramref name="source"/> to <paramref name="folder"/>, a
    /// folder or the top of a vault.</summary>
    Task<IReadOnlyList<ExternalOutcome>> AddAsync(string source, IReadOnlyList<string> inputs, string folder, CancellationToken ct);

    /// <summary>Updates the note at <paramref name="note"/>; else every external note under <paramref name="folder"/>, or
    /// (both null) in every vault she may write. The note knows its source.</summary>
    Task<IReadOnlyList<ExternalOutcome>> UpdateAsync(string? note, string? folder, CancellationToken ct);

    /// <summary>Her languages, in her order.</summary>
    Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct);

    /// <summary>Makes <paramref name="language"/>, one of the note's stored languages, its main one.</summary>
    Task SetMainAsync(string note, string language, CancellationToken ct);
}
