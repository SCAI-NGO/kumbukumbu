// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;

namespace Kumbu.Core.Wikipedia;

/// <summary>A language a search row's item has: its title there and Wikipedia's short description, if any.</summary>
public sealed record WikiLanguage(string Language, string Title, string? Description);

/// <summary>One item found (or one page without an item), in her languages first; <see cref="Already"/> is the path of
/// its article already in her vault.</summary>
public sealed record WikiRow(string? Item, IReadOnlyList<WikiLanguage> Languages, bool Disambiguation, string? Already);

/// <summary>What became of one input of an add, or one article of an update: the article's path, and a sentence when
/// nothing was written (the path then names the article already there, if any). <see cref="Unchanged"/>: an update
/// found nothing newer and wrote nothing.</summary>
public sealed record WikiOutcome(string Input, string? Path, string? Refusal, bool Unchanged = false);

/// <summary>Why nothing was asked or written: no Wikipedia vault, a type the admin doesn't allow, an app that may not
/// fetch (the sentence links to the switch), a path outside the vault, Wikipedia away.</summary>
public sealed class WikipediaRefusal(string sentence, ShellErrorKind kind, string? code = null) : Exception(sentence)
{
    public ShellErrorKind Kind { get; } = kind;

    public string? Code { get; } = code;
}

/// <summary>
/// A person's Wikipedia articles for <c>sh wikipedia</c> (mount vaults design §8), for the caller of the request. Paths
/// are in the caller's view. Every method throws <see cref="WikipediaRefusal"/> for what it refuses.
/// </summary>
public interface IWikipedia
{
    /// <summary>Search in each of her languages, the hits joined by item.</summary>
    Task<IReadOnlyList<WikiRow>> SearchAsync(string query, CancellationToken ct);

    /// <summary>Adds each input (a link, a title or a Q-id) to <paramref name="folder"/>, a folder or the top of a vault.</summary>
    Task<IReadOnlyList<WikiOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct);

    /// <summary>Updates the article at <paramref name="path"/>, or every article for null.</summary>
    Task<IReadOnlyList<WikiOutcome>> UpdateAsync(string? path, CancellationToken ct);

    /// <summary>Her languages, in her order.</summary>
    Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct);
}
