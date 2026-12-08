// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Board;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Notes;

/// <summary>
/// What makes up a vault's structure (collab design §3.3): the files and commands only those who may maintain the
/// vault can change. One list, so further structural files are one line each.
/// </summary>
public static class StructuralFiles
{
    /// <summary>The structural files of <paramref name="vault"/>: the board's definition, the property types every
    /// query of the vault reads its values by (security audit 0.8.0, L8-24: a writer changed how everyone's queries read),
    /// and the home note that opens the vault for every member (ADR 0120).</summary>
    public static IEnumerable<VaultPath> Of(string vault) => [BoardPaths.Definition(vault), DeclaredTypes(vault), HomeNote(vault)];

    /// <summary>The vault's <c>.obsidian/types.json</c>, Obsidian's declared property types.</summary>
    public static VaultPath DeclaredTypes(string vault) => VaultPath.Root.Child(vault).Child(".obsidian").Child("types.json");

    /// <summary>The vault's home note, where Obsidian's Homepage plugin keeps it: <c>.obsidian/plugins/homepage/data.json</c>.</summary>
    public static VaultPath HomeNote(string vault) =>
        VaultPath.Root.Child(vault).Child(".obsidian").Child("plugins").Child("homepage").Child("data.json");

    /// <summary>The commands that change structure whatever path they name.</summary>
    public static readonly IReadOnlySet<string> StructuralCommands = new HashSet<string>(StringComparer.Ordinal)
    {
        "mkcp", "rmcp", "board create", "board rename_column",
    };

    public static bool IsStructural(VaultPath path) => path.Vault is { } vault && Of(vault).Contains(path);

    /// <summary>Whether a structural file lies below <paramref name="folder"/> (a move or removal of the folder takes it along).</summary>
    public static bool ContainsStructural(VaultPath folder) => folder.Vault is { } vault && Of(vault).Any(p => Checkpoint.IsBelow(p, folder));
}
