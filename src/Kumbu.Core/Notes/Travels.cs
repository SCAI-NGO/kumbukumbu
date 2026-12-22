// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Links;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>
/// What a note takes along when it moves into another vault, so that links lead to their notes again once both are there
/// (ADR 0221). Every path here begins with its vault's id. For mending links only, and never shown: who reads the note may
/// not know the vaults it was in.
/// </summary>
/// <param name="Places">Where the note lay, oldest first.</param>
/// <param name="Links">The note's links to notes that stayed behind: the target as written, and the note it led to.</param>
public sealed record Travels(IReadOnlyList<VaultPath> Places, IReadOnlyDictionary<string, VaultPath> Links)
{
    /// <summary>More moves between vaults than anyone makes with one note: the oldest places go first.</summary>
    private const int MaxPlaces = 10;

    /// <summary>What <paramref name="note"/> takes along out of the vault with the id <paramref name="vaultId"/>, leaving what
    /// <paramref name="links"/> led to behind.</summary>
    public static Travels After(StoredNote note, string vaultId, IReadOnlyDictionary<string, VaultPath> links) =>
        new([.. (note.Travels?.Places ?? []).Append(note.Path.WithVault(vaultId)).TakeLast(MaxPlaces)], links);
}

/// <summary>The notes of a vault that came from another one, by where they lay before (<see cref="Travels.Places"/>).</summary>
internal sealed class Arrivals
{
    private readonly Dictionary<VaultPath, VaultPath> _now;
    private readonly Dictionary<string, LinkResolver> _named = new(StringComparer.Ordinal);

    /// <param name="notes">The notes by where they are now.</param>
    /// <param name="aliases">The aliases of the vault's notes.</param>
    public Arrivals(IEnumerable<KeyValuePair<VaultPath, Travels>> notes, IReadOnlyDictionary<VaultPath, IReadOnlyList<string>> aliases)
    {
        // Two notes that lay at one place, one after the other: which of them a link meant can't be told.
        _now = notes.SelectMany(n => n.Value.Places.Distinct().Select(place => (Place: place, Now: n.Key)))
            .GroupBy(p => p.Place).Where(g => g.Count() == 1).ToDictionary(g => g.Key, g => g.First().Now);
        var names = _now.ToDictionary(p => p.Key, p => aliases.GetValueOrDefault(p.Value) ?? []);
        foreach (var vault in _now.Keys.GroupBy(p => p.Vault!)) _named[vault.Key] = new LinkResolver(vault.Key, vault, [], names);
    }

    /// <summary>Where the note is now that lay at <paramref name="place"/>; null if none did, or more than one.</summary>
    public VaultPath? At(VaultPath place) => _now.GetValueOrDefault(place);

    /// <summary>Where the note is now that <paramref name="link"/> named, in a note at <paramref name="linking"/> (its vault by
    /// the id), before it left that vault; null if there is none.</summary>
    public VaultPath? Named(VaultPath linking, NoteLink link) =>
        link.Target.Trim().Length > 0 && _named.GetValueOrDefault(linking.Vault!)?.Resolve(linking, link) is { Kind: LinkKind.Note, Target: { } was } ? _now[was] : null;
}
