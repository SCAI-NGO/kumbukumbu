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
/// <param name="Here">Since when it has been where it is.</param>
/// <param name="Links">The note's links that didn't come along with their notes, by <see cref="Key"/>.</param>
/// <param name="Partial">Whether links were left out of <paramref name="Links"/>, once there were too many (<see cref="MaxLinks"/>).</param>
public sealed record Travels(IReadOnlyList<Travels.Place> Places, DateTime Here, IReadOnlyDictionary<string, Travels.Left> Links, bool Partial = false)
{
    /// <summary>A place holds one note at a time, so a place and a time name a note, whatever took its place since.</summary>
    public sealed record Place(VaultPath Path, DateTime Since, DateTime Until);

    /// <summary>A link left behind at <paramref name="At"/>: it led to the note at <paramref name="To"/>, or to no note
    /// (null), read in a note at <paramref name="From"/>. The two are in different vaults where a link that led nowhere in the
    /// vault it was written in led to a note of the next one.</summary>
    public sealed record Left(VaultPath? To, VaultPath From, DateTime At);

    /// <summary>More moves than a note usually makes: the oldest places go first.</summary>
    private const int MaxPlaces = 10;

    /// <summary>More links left behind than anyone moves the notes of; it bounds the sealed record.</summary>
    internal const int MaxLinks = 1000;

    private static readonly IReadOnlyDictionary<string, Left> NoLinks = new Dictionary<string, Left>();

    /// <summary>What a link is known by: its target as written, and its kind, as only a wikilink names an alias.</summary>
    public static string Key(NoteLink link) => (link is WikiLink ? "[[" : "(") + link.Target;

    /// <summary>The id of the vault in which <paramref name="link"/> was written, in a note with the record <paramref name="travels"/>
    /// now in the vault with the id <paramref name="vaultId"/>; null if it isn't known: the record is <see cref="Partial"/>.</summary>
    public static string? WrittenIn(string vaultId, Travels? travels, NoteLink link) => travels?.Links.GetValueOrDefault(Key(link)) is { } took
        ? took.From.Vault
        : travels is { Partial: true } ? null : vaultId;

    /// <summary>The record of a copy made at <paramref name="now"/> of the note that has this one: its links, as where each was written holds for the copy too, but
    /// not its places, as the copy isn't the note (ADR 0221, 0224). Null if there is none to keep.</summary>
    public Travels? OfCopy(DateTime now) => Links.Count == 0 && !Partial ? null : new Travels([], now, Links, Partial);

    /// <summary>The record once <paramref name="links"/> were rewritten, which made the text <paramref name="content"/>: what is known
    /// of a link is known of its new form. The old one stays known for a revert, while there is room.</summary>
    public Travels Rewritten(IReadOnlyList<(NoteLink Link, string Replacement)> links, string content)
    {
        var known = new Dictionary<string, Left>(Links, StringComparer.Ordinal);
        foreach (var (link, replacement) in links)
        {
            if (Links.GetValueOrDefault(Key(link)) is { } took && NoteLink.Parse(replacement) is [var now, ..]) known.TryAdd(Key(now), took);
        }

        if (known.Count <= MaxLinks) return this with { Links = known };
        var there = NoteLink.Parse(content).Select(Key).ToHashSet(StringComparer.Ordinal);
        known = known.Where(l => there.Contains(l.Key)).ToDictionary(StringComparer.Ordinal);
        return this with { Links = known.Take(MaxLinks).ToDictionary(StringComparer.Ordinal), Partial = Partial || known.Count > MaxLinks };
    }

    /// <summary>Since when the note has been where it is.</summary>
    public static DateTime Since(StoredNote note) => note.Travels?.Here ?? NoteCreation.Of(note).At;

    /// <summary>The record of <paramref name="note"/> after a move at <paramref name="now"/>, out of its place in the vault with the
    /// id <paramref name="vaultId"/>; <paramref name="links"/>, if it leaves the vault too, else what it had. A store records every
    /// move within a vault by it, whoever makes it, with the links as the move wrote them.</summary>
    public static Travels After(StoredNote note, string vaultId, DateTime now, IReadOnlyDictionary<string, Left>? links = null) =>
        Next(note, vaultId, now, now, links);

    /// <summary>The record of a note back from the trash at <paramref name="now"/>: another note may have had its place since.</summary>
    public static Travels Back(TrashedNote trashed, string vaultId, DateTime now) => Next(trashed.Note, vaultId, trashed.DeletedAt, now, null);

    private static Travels Next(StoredNote note, string vaultId, DateTime until, DateTime here, IReadOnlyDictionary<string, Left>? links) => new(
        [.. (note.Travels?.Places ?? []).Append(new Place(note.Path.WithVault(vaultId), Since(note), until)).TakeLast(MaxPlaces)], here,
        links ?? note.Travels?.Links ?? NoLinks, note.Travels is { Partial: true });
}

/// <summary>The notes of a vault by where they lay before (<see cref="Travels.Places"/>).</summary>
internal sealed class Arrivals
{
    private readonly ILookup<VaultPath, (VaultPath Now, Travels.Place Place, bool Left)> _at;
    private readonly IReadOnlyDictionary<VaultPath, IReadOnlyList<string>> _aliases;
    private readonly Dictionary<string, LinkResolver> _named = new(StringComparer.Ordinal);
    private readonly string _vaultId;

    /// <param name="vaultId">The vault's id.</param>
    /// <param name="notes">Its notes by where they are now.</param>
    /// <param name="aliases">The aliases of the vault's notes.</param>
    public Arrivals(string vaultId, IEnumerable<KeyValuePair<VaultPath, Travels>> notes, IReadOnlyDictionary<VaultPath, IReadOnlyList<string>> aliases)
    {
        _vaultId = vaultId;
        _at = notes.SelectMany(n => n.Value.Places.Select((p, i) => (
            Now: n.Key, Place: p, Left: p.Path.Vault != (i + 1 < n.Value.Places.Count ? n.Value.Places[i + 1].Path.Vault : vaultId)))).ToLookup(p => p.Place.Path);
        _aliases = aliases;
    }

    /// <summary>Where the note is now that a link a note took along meant; <paramref name="left"/> tells which. One that is
    /// back in the vault it was written in means what it names there, not the note it led to elsewhere (ADR 0224).</summary>
    public VaultPath? Meant(Travels.Left left, NoteLink link) => left.To is not { } to || (left.From.Vault == _vaultId && to.Vault != _vaultId)
        ? Named(left.From, link)
        : At(to, left.At);

    /// <summary>Where the note is now that lay at <paramref name="place"/> at <paramref name="when"/>; null if none did.</summary>
    private VaultPath? At(VaultPath place, DateTime when) => One(_at[place].Where(p => p.Place.Since <= when && when <= p.Place.Until));

    /// <summary>Where the note is now that <paramref name="link"/>, in a note at <paramref name="linking"/> (its vault by the id),
    /// names among the places from which notes left its vault: the last one that did there. A move within the vault takes the
    /// links to the note along, so what still names a place it had before doesn't mean it. Null if there is none.</summary>
    public VaultPath? Named(VaultPath linking, NoteLink link)
    {
        if (link.Target.Trim().Length == 0) return null;
        if (!_named.TryGetValue(linking.Vault!, out var resolver))
        {
            var places = _at.Where(g => g.Key.Vault == linking.Vault && g.Any(p => p.Left)).Select(g => g.Key).ToList();
            var names = places.ToDictionary(p => p, p => Last(p) is { } now ? _aliases.GetValueOrDefault(now) ?? [] : []);
            _named[linking.Vault!] = resolver = new LinkResolver(linking.Vault!, places, [], names);
        }

        return resolver.Resolve(linking, link) is { Kind: LinkKind.Note, Target: { } was } ? Last(was) : null;
    }

    private VaultPath? Last(VaultPath place) =>
        _at[place].Where(p => p.Left).ToList() is var left && left.Max(p => p.Place.Until) is var last ? One(left.Where(p => p.Place.Until == last)) : null;

    private static VaultPath? One(IEnumerable<(VaultPath Now, Travels.Place Place, bool Left)> notes) =>
        notes.Select(n => n.Now).Distinct().Take(2).ToList() is [var one] ? one : null;
}
