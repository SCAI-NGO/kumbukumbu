// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Tests.Wikipedia;

public class ArticleNoteImagesTests
{
    private const string Body = "Schiller was a poet.\n\n![Schiller in 1793](kumbu-source-image:Schiller.jpg)\n\nHe wrote plays.";

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private static NoteSource Source(IReadOnlyDictionary<string, SourceImage>? images, string body = Body) => new(
        "wikipedia", "Q22670",
        new Dictionary<string, SourceLanguage>
        {
            ["en"] = new("Friedrich Schiller", 1, new DateTime(2037, 1, 1, 0, 0, 0, DateTimeKind.Utc)),
            ["de"] = new("Friedrich Schiller", 1, new DateTime(2037, 1, 1, 0, 0, 0, DateTimeKind.Utc)),
        },
        "en", new Dictionary<string, string> { ["en"] = body, ["de"] = body }, images);

    private static Dictionary<string, SourceImage> Stored(string author = "Ludovike Simanowiz", string licence = "Public domain") =>
        new() { ["Schiller.jpg"] = new("Schiller.jpg", "ab12", author, licence) };

    private static string Compose(NoteSource source, string note) => ArticleNote.Compose(source, "en", (_, _) => null, P(note));

    [Fact]
    public void Image_files_read_back_from_the_canonical_body()
    {
        const string canonical = "---\nBorn: Marbach\n---\n![A](kumbu-source-image:A%3F_b.jpg)\n\n> ![B](kumbu-source-image:B.png)\n\n![A again](kumbu-source-image:A%3F_b.jpg)\n";

        Assert.Equal(["A?_b.jpg", "B.png"], ArticleNote.ImageFiles(canonical));
    }

    [Fact]
    public void Stored_image_becomes_embed_and_attribution()
    {
        var content = Compose(Source(Stored()), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains(
            "\n![Schiller in 1793](/Thinkers/.wikipedia/Friedrich%20Schiller/Schiller.jpg)\n"
            + "*Schiller in 1793* · Ludovike Simanowiz · [Public domain](https://commons.wikimedia.org/wiki/File:Schiller.jpg)\n", content);
        Assert.DoesNotContain("kumbu-source-image", content);
    }

    [Fact]
    public void Unstored_image_stays_link()
    {
        var content = Compose(Source(null), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains("\n[Image: Schiller in 1793](https://commons.wikimedia.org/wiki/File:Schiller.jpg)\n", content);
        Assert.DoesNotContain("kumbu-source-image", content);
    }

    [Fact]
    public void Moved_note_resolves_new_folder()
    {
        var source = Source(Stored());

        var content = Compose(source, "/Vault/Poets/Schiller.md");

        Assert.Contains("![Schiller in 1793](/Poets/.wikipedia/Schiller/Schiller.jpg)", content);
    }

    [Fact]
    public void Empty_licence_reads_licence()
    {
        var content = Compose(Source(Stored(licence: "")), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains(" · Ludovike Simanowiz · [Licence](https://commons.wikimedia.org/wiki/File:Schiller.jpg)\n", content);
    }

    [Fact]
    public void Author_markdown_is_escaped()
    {
        var content = Compose(Source(Stored("A*B [x]")), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains(" · A\\*B \\[x\\] · ", content);
    }

    [Fact]
    public void Searchable_shows_alt_text_only()
    {
        var text = ArticleNote.Searchable(Source(Stored()), "de");

        Assert.NotNull(text);
        Assert.Contains("\nSchiller in 1793\n", text);
        Assert.DoesNotContain("kumbu-source-image", text);
        Assert.DoesNotContain("Ludovike", text);
    }

    [Fact]
    public void Odd_file_names_resolve()
    {
        const string file = "Ève_&_\"Ö\"?#%.jpg";
        var body = $"![Odd](kumbu-source-image:{ArticleConverter.Title(file)})";
        var images = new Dictionary<string, SourceImage> { [file] = new("Ève & Ö.jpg", "cd", "Someone", "CC BY 4.0") };

        var content = Compose(Source(images, body), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains("![Odd](/Thinkers/.wikipedia/Friedrich%20Schiller/Ève%20&%20Ö.jpg)", content);
        Assert.Contains($"[CC BY 4.0](https://commons.wikimedia.org/wiki/File:{ArticleConverter.Title(file)})", content);
    }

    [Theory]
    [InlineData("> ", "> ")]
    [InlineData("> > ", "> > ")]
    [InlineData("- ", "  ")]
    [InlineData("1. ", "   ")]
    [InlineData("  - ", "    ")]
    [InlineData("> - ", ">   ")]
    public void Stored_image_behind_a_quote_or_list_indent_keeps_the_prefix(string first, string rest)
    {
        var content = Compose(Source(Stored(), $"{first}![Schiller in 1793](kumbu-source-image:Schiller.jpg)"), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains(
            $"\n{first}![Schiller in 1793](/Thinkers/.wikipedia/Friedrich%20Schiller/Schiller.jpg)\n"
            + $"{rest}*Schiller in 1793* · Ludovike Simanowiz · [Public domain](https://commons.wikimedia.org/wiki/File:Schiller.jpg)\n", content);
        Assert.DoesNotContain("kumbu-source-image", content);
    }

    [Theory]
    [InlineData("> ")]
    [InlineData("- ")]
    [InlineData("2. ")]
    public void Unstored_image_behind_a_quote_or_list_indent_stays_link(string prefix)
    {
        var content = Compose(Source(null, $"{prefix}![Schiller in 1793](kumbu-source-image:Schiller.jpg)"), "/Vault/Thinkers/Friedrich Schiller.md");

        Assert.Contains($"\n{prefix}[Image: Schiller in 1793](https://commons.wikimedia.org/wiki/File:Schiller.jpg)\n", content);
    }

    [Fact]
    public void Searchable_unescapes_the_alt_text()
    {
        var text = ArticleNote.Searchable(Source(Stored(), @"![2 \* 3 &lt;b&gt; \[x\]](kumbu-source-image:Schiller.jpg)"), "de");

        Assert.Contains("\n2 * 3 <b> [x]\n", text);
    }
}
