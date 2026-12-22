// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>
/// Where a note was, and what it took along when it moved into another vault, so that links lead to their notes again once
/// both are there (ADR 0221). Every path here begins with its vault's id. For mending links only, and never shown: who
/// reads the note may not know the vaults it was in.
/// </summary>
/// <param name="Places">Where the note lay before, oldest first, moves within a vault included.</param>
/// <param name="Links">The note's links that didn't come along with their notes, by <see cref="Key"/>.</param>
public sealed record Travels(IReadOnlyList<Travels.Place> Places, IReadOnlyDictionary<string, Travels.Left> Links)
{
    /// <summary>A place holds one note at a time, so a place and a time name a note, whatever took its place since.</summary>
    public sealed record Place(VaultPath Path, DateTime Since, DateTime Until);

    /// <summary>A link left behind at <paramref name="At"/>: it led to the note at <paramref name="To"/>, or led nowhere already
    /// (null), read in a note at <paramref name="From"/>.</summary>
    public sealed record Left(VaultPath? To, VaultPath From, DateTime At);

    /// <summary>More moves than a note usually makes: the oldest places go first.</summary>
    private const int MaxPlaces = 10;

    private static readonly IReadOnlyDictionary<string, Left> NoLinks = new Dictionary<string, Left>();

    /// <summary>What a link is known by: its target as written, and its kind, as only a wikilink names an alias.</summary>
    public static string Key(NoteLink link) => (link is WikiLink ? "[[" : "(") + link.Target;

    /// <summary>Since when the note has been where it is.</summary>
    public static DateTime Since(StoredNote note) => note.Travels is { Places: [.., var last] } ? last.Until : NoteCreation.Of(note).At;

    /// <summary>What <paramref name="note"/> takes along as it leaves its place at <paramref name="now"/>, in the vault with the id
    /// <paramref name="vaultId"/>; <paramref name="links"/>, if it leaves the vault too, else what it had.</summary>
    public static Travels After(StoredNote note, string vaultId, DateTime now, IReadOnlyDictionary<string, Left>? links = null) => new(
        [.. (note.Travels?.Places ?? []).Append(new Place(note.Path.WithVault(vaultId), Since(note), now)).TakeLast(MaxPlaces)],
        links ?? note.Travels?.Links ?? NoLinks);
}

/// <summary>The notes of a vault by where they lay before (<see cref="Travels.Places"/>).</summary>
internal sealed class Arrivals
{
    private readonly ILookup<VaultPath, (VaultPath Now, Travels.Place Place)> _at;
    private readonly IReadOnlyDictionary<VaultPath, IReadOnlyList<string>> _aliases;
    private readonly Dictionary<string, LinkResolver> _named = new(StringComparer.Ordinal);

    /// <param name="notes">The notes by where they are now.</param>
    /// <param name="aliases">The aliases of the vault's notes.</param>
    public Arrivals(IEnumerable<KeyValuePair<VaultPath, Travels>> notes, IReadOnlyDictionary<VaultPath, IReadOnlyList<string>> aliases)
    {
        _at = notes.SelectMany(n => n.Value.Places.Select(p => (Now: n.Key, Place: p))).ToLookup(p => p.Place.Path);
        _aliases = aliases;
    }

    /// <summary>Where the note is now that a link a note took along meant; <paramref name="left"/> tells which.</summary>
    public VaultPath? Meant(Travels.Left left, NoteLink link) => left.To is { } to ? At(to, left.At) : Named(left.From, link);

    /// <summary>Where the note is now that lay at <paramref name="place"/> at <paramref name="when"/>; null if none did.</summary>
    private VaultPath? At(VaultPath place, DateTime when) => One(_at[place].Where(p => p.Place.Since <= when && when <= p.Place.Until));

    /// <summary>Where the note is now that <paramref name="link"/>, in a note at <paramref name="linking"/> (its vault by the id),
    /// names among the places of its vault that notes have left: the last one that lay there, as a move within the vault
    /// takes the links to it along. Null if there is none.</summary>
    public VaultPath? Named(VaultPath linking, NoteLink link)
    {
        if (link.Target.Trim().Length == 0) return null;
        if (!_named.TryGetValue(linking.Vault!, out var resolver))
        {
            var places = _at.Select(g => g.Key).Where(p => p.Vault == linking.Vault).ToList();
            var names = places.ToDictionary(p => p, p => Last(p) is { } now ? _aliases.GetValueOrDefault(now) ?? [] : []);
            _named[linking.Vault!] = resolver = new LinkResolver(linking.Vault!, places, [], names);
        }

        return resolver.Resolve(linking, link) is { Kind: LinkKind.Note, Target: { } was } ? Last(was) : null;
    }

    private VaultPath? Last(VaultPath place) => _at[place].Max(p => p.Place.Until) is var last ? One(_at[place].Where(p => p.Place.Until == last)) : null;

    private static VaultPath? One(IEnumerable<(VaultPath Now, Travels.Place Place)> notes) =>
        notes.Select(n => n.Now).Distinct().Take(2).ToList() is [var one] ? one : null;
}
