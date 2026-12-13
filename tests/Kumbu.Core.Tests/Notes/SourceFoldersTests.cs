// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Notes;

public class SourceFoldersTests
{
    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    [Theory]
    [InlineData("/V/.wikipedia/Note/a.jpg")]
    [InlineData("/V/A/B/.zotero/Paper/a.pdf")]
    [InlineData("/V/.wikipedia")]
    public void A_known_sources_folder_at_any_depth_is_within(string path) => Assert.True(SourceFolders.IsWithin(P(path)));

    [Theory]
    [InlineData("/V/.obsidian/app.json")]
    [InlineData("/V/.wikipedia.md")]
    [InlineData("/V/Notes/wikipedia/a.md")]
    [InlineData("/V/Notes/a.md")]
    [InlineData("/.wikipedia")]
    public void Other_paths_are_not(string path) => Assert.False(SourceFolders.IsWithin(P(path)));

    [Theory]
    [InlineData("/V/.wikipedia/Note/a.jpg", "wikipedia")]
    [InlineData("/V/A/.zotero/Paper/a.pdf", "zotero")]
    [InlineData("/V/A/a.pdf", null)]
    public void TypeOf_names_the_folders_source(string path, string? type) => Assert.Equal(type, SourceFolders.TypeOf(P(path)));

    [Fact]
    public void Rebased_puts_a_file_into_the_moved_notes_folder()
    {
        Assert.Equal(P("/V/People/.wikipedia/Friedrich Schiller/x/a.jpg"), SourceFolders.Rebased(P("/V/.wikipedia/Schiller/x/a.jpg"), P("/V/Schiller.md"), P("/V/People/Friedrich Schiller.md"), "wikipedia"));
        Assert.Null(SourceFolders.Rebased(P("/V/.wikipedia/Schillers/a.jpg"), P("/V/Schiller.md"), P("/V/People/Schiller.md"), "wikipedia"));
        Assert.Null(SourceFolders.Rebased(P("/V/.zotero/Schiller/a.jpg"), P("/V/Schiller.md"), P("/V/People/Schiller.md"), "wikipedia"));
    }
}
