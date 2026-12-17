// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Board;
using Kumbu.Core.Zotero;

namespace Kumbu.Core.Tests.Zotero;

public sealed class ZoteroNoteTests
{
    private static string Golden(string name) => File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Zotero", "Fixtures", name)).ReplaceLineEndings("\n");

    private static ZoteroChild Annotation(string key, string text, string? comment = null, string page = "1", string type = "highlight", string sort = "00001|000001|00001", string? colour = "#ffd400", params string[] tags) =>
        ZoteroWorld.Child(key, "annotation", "PDFKEY22", new
        {
            annotationType = type, annotationText = text, annotationComment = comment ?? "", annotationPageLabel = page, annotationSortIndex = sort,
            annotationColor = colour, tags = tags.Select(t => new { tag = t }).ToArray(),
        });

    [Fact]
    public void Identity_doi_then_isbn_then_item()
    {
        Assert.Equal("zotero:doi:10.48550/arxiv.1706.03762", ZoteroWork.Identity(ZoteroWorld.Preprint()));
        Assert.Equal("zotero:isbn:9780486437392", ZoteroWork.Identity(ZoteroWorld.Item("Book", "book", new { ISBN = "0-486-43739-6" })));
        Assert.Equal("zotero:doi:10.1/x", ZoteroWork.Identity(ZoteroWorld.Item("Both", "book", new { ISBN = "0-486-43739-6", DOI = "https://doi.org/10.1/X" })));
        Assert.Equal("zotero:item:users/1234567/ABCD2345", ZoteroWork.Identity(ZoteroWorld.Item("Neither", extra: new { DOI = "", ISBN = (string?)null })));
        Assert.Equal("zotero:item:groups/9/ABCD2345", ZoteroWork.Identity(ZoteroWorld.Item("Group") with { Library = "groups/9" }));
    }

    [Fact]
    public void Compose_matches_fixture()
    {
        var item = ZoteroWorld.Preprint();
        var source = ZoteroWorld.Source(item, pdfPath: "/Papers/Attention Is All You Need.pdf");
        Assert.Equal(Golden("attention.md"), ZoteroNote.Compose(source, shared: false));
    }

    [Fact]
    public void Compose_shared_matches_fixture()
    {
        var item = ZoteroWorld.Preprint();
        var source = ZoteroWorld.Source(item, pdfPath: "/Papers/Attention Is All You Need.pdf");
        var privateKeys = new[] { "YFIZX6LX" };
        source = source with { Blocks = [source.Blocks[0] with { PrivateKeys = privateKeys }] };
        var text = ZoteroNote.Compose(source, shared: true);
        Assert.DoesNotContain("a fine title", text);
        Assert.Equal(Golden("attention-shared.md"), text);
    }

    [Fact]
    public void Collections_become_tags()
    {
        var item = ZoteroWorld.Item("Paper", extra: new { tags = new[] { new { tag = "Machine Learning", type = 1 } } });
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item, collections: ["Reading list", "Thesis/Chapter 2"]), shared: false);
        var tags = (IReadOnlyList<object?>)Frontmatter.Read(text).Values["tags"]!;
        Assert.Equal(["Machine-Learning", "Reading-list", "Thesis/Chapter-2"], tags.Cast<string>());
    }

    [Fact]
    public void Reserved_keys_not_taken()
    {
        var item = ZoteroWorld.Item("Paper", extra: new { tags = new[] { new { tag = "due" }, new { tag = "handoff" }, new { tag = "type" } } });
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item), shared: false);
        var values = Frontmatter.Read(text).Values;
        Assert.Equal(["due", "handoff", "type"], ((IReadOnlyList<object?>)values["tags"]!).Cast<string>());
        Assert.DoesNotContain("due", values.Keys);
        Assert.DoesNotContain("handoff", values.Keys);
        Assert.DoesNotContain("type", values.Keys);
    }

    [Fact]
    public void Private_left_out_when_shared_kept_when_not()
    {
        var secret = Annotation("AAAAAAA1", "secret quote", "secret comment", tags: "Private");
        var open = Annotation("AAAAAAA2", "open quote", sort: "00002|000001|00001");
        var note = ZoteroWorld.Child("NNNNNNN1", "note", "ABCD2345", new { note = "<p>secret note</p>", tags = new[] { new { tag = "private" } } });
        var plain = ZoteroWorld.Child("NNNNNNN2", "note", "ABCD2345", new { note = "<p>open note</p>", tags = Array.Empty<object>() });
        var item = ZoteroWorld.Item("Paper", children: [secret, open, note, plain]);
        var source = ZoteroWorld.Source(item) with { Blocks = [ZoteroWorld.Block("Anna", [secret, open], [note, plain], "AAAAAAA1", "NNNNNNN1")] };

        var kept = ZoteroNote.Compose(source, shared: false);
        Assert.Contains("secret quote", kept);
        Assert.Contains("secret comment", kept);
        Assert.Contains("secret note", kept);

        var shared = ZoteroNote.Compose(source, shared: true);
        Assert.DoesNotContain("secret", shared);
        Assert.Contains("open quote", shared);
        Assert.Contains("open note", shared);
    }

    [Fact]
    public void A_block_names_its_edition_when_its_date_or_publisher_differs_from_the_homes()
    {
        var item = ZoteroWorld.Item("Book", "book", new { date = "2001", publisher = "Dover" });
        var home = ZoteroWorld.Block("Anna", [Annotation("AAAAAAA1", "home quote")], []) with { Date = "2001", Publisher = "Dover" };
        var same = ZoteroWorld.Block("Ben", [Annotation("AAAAAAA2", "same quote")], []) with { Key = "BBBBBBB2", Date = "2001", Publisher = "Dover" };
        var other = ZoteroWorld.Block("Cleo", [Annotation("AAAAAAA3", "other quote")], []) with { Key = "CCCCCCC3", Date = "2015", Publisher = "Penguin" };
        var publisher = ZoteroWorld.Block("Dora", [], [ZoteroWorld.Child("NNNNNNN1", "note", "DDDDDDD4", new { note = "<p>a note</p>" })])
            with { Key = "DDDDDDD4", Date = "2001", Publisher = "Penguin" };
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item) with { Blocks = [home, same, other, publisher] }, shared: false);

        Assert.Equal(2, text.Split("Edition: ").Length - 1);
        Assert.Contains("## Annotations · Cleo\n\n_Edition: 2015, Penguin_\n\n> other quote", text);
        Assert.Contains("## Notes · Dora\n\n_Edition: 2001, Penguin_\n\na note", text);
    }

    [Fact]
    public void A_block_with_only_private_parts_has_no_headings_when_shared()
    {
        var secret = Annotation("AAAAAAA1", "secret quote");
        var item = ZoteroWorld.Item("Paper", children: [secret]);
        var source = ZoteroWorld.Source(item) with { Blocks = [ZoteroWorld.Block("Anna", [secret], [], "AAAAAAA1")] };
        Assert.DoesNotContain("## ", ZoteroNote.Compose(source, shared: true));
        Assert.Contains("## Annotations · Anna", ZoteroNote.Compose(source, shared: false));
    }

    [Fact]
    public void Image_annotation_is_a_line()
    {
        var area = Annotation("AAAAAAA1", "", "look at figure 1", page: "4", type: "image");
        var ink = Annotation("AAAAAAA2", "", page: "5", type: "ink", sort: "00005|000001|00001");
        var item = ZoteroWorld.Item("Paper", children: [area, ink]);
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item), shared: false);
        Assert.Contains("Area on p. 4\n\nlook at figure 1", text);
        Assert.Contains("Area on p. 5", text);
        Assert.DoesNotContain("> ", text);
    }

    [Fact]
    public void Annotations_follow_their_sort_index_with_page_and_colour()
    {
        var second = Annotation("AAAAAAA1", "second", page: "10", sort: "00009|000001|00001", colour: "#5fb236");
        var first = Annotation("AAAAAAA2", "first\nin two lines", "my comment", page: "ii", sort: "00001|000001|00001", colour: "#ff6666");
        var item = ZoteroWorld.Item("Paper", children: [second, first]);
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item), shared: false);
        Assert.Contains("> first\n> in two lines\n\n— p. ii · Red\n\nmy comment\n\n> second\n\n— p. 10 · Green", text);
    }

    [Fact]
    public void Html_script_and_javascript_links_dropped()
    {
        var md = ZoteroHtml.ToMarkdown(
            "<p>Hello <script>alert(1)</script><b>bold</b> and <a href=\"javascript:alert(1)\">bad</a> <a href=\"https://example.org/a b(1)\">good</a> "
            + "<a href=\"data:text/html,x\">data</a> <img src=x onerror=alert(1)><span onclick=\"x()\">span</span></p>");
        Assert.Equal("Hello **bold** and bad [good](https://example.org/a%20b%281%29) data span", md);
        Assert.DoesNotContain("alert", md);
        Assert.DoesNotContain("<", md);
    }

    [Fact]
    public void Html_paragraphs_emphasis_lists_and_headings()
    {
        var md = ZoteroHtml.ToMarkdown(
            "<div data-schema-version=\"9\"><h1>Title</h1><p>one <em>two</em></p><p></p><ul><li>a</li><li>b<ul><li>c</li></ul></li></ul><ol><li>x</li><li>y</li></ol>"
            + "<p>line<br>break</p><p>1. not a list</p></div>");
        Assert.Equal("### Title\n\none *two*\n\n- a\n- b\n  - c\n\n1. x\n2. y\n\nline  \nbreak\n\n1\\. not a list", md);
    }

    /// <summary>Preformatted text stays code wherever it stands, in a list item or after a list, as a fence longer
    /// than any run of backticks in it.</summary>
    [Theory]
    [InlineData("<ul><li>a<pre>[[X]] #t</pre></li></ul>", "- a\n  ```\n  [[X]] #t\n  ```")]
    [InlineData("<ul><li>a</li></ul><pre>[[X]]\n- [ ] task</pre>", "- a\n\n```\n[[X]]\n- [ ] task\n```")]
    [InlineData("<pre>a ``` b</pre>", "````\na ``` b\n````")]
    public void Html_pre_is_fenced(string html, string expected) => Assert.Equal(expected, ZoteroHtml.ToMarkdown(html));

    [Fact]
    public void Html_nested_too_deeply_does_not_overflow()
    {
        var md = ZoteroHtml.ToMarkdown(string.Concat(Enumerable.Repeat("<div>", 5000)) + "deep" + string.Concat(Enumerable.Repeat("</div>", 5000)));
        Assert.Contains("deep", md);
    }

    [Theory]
    [InlineData("a/b\\c", "a-b-c")]
    [InlineData("../../etc/passwd", "-..-etc-passwd")]
    [InlineData("What? *Why*: now", "What Why - now")]
    [InlineData("tab\there\nnew\u0007line", "tabherenewline")]
    public void Title_with_slashes_and_dots_sanitised(string title, string expected) =>
        Assert.Equal(expected, ZoteroNote.Name(ZoteroWorld.Item(title)));

    [Fact]
    public void A_very_long_title_is_cut_to_250_bytes() =>
        Assert.True(System.Text.Encoding.UTF8.GetByteCount(ZoteroNote.Name(ZoteroWorld.Item(new string('é', 2000)))) <= 250);

    [Fact]
    public void A_title_that_sanitises_to_nothing_is_named_by_its_key() =>
        Assert.Equal("ABCD2345", ZoteroNote.Name(ZoteroWorld.Item("???")));

    [Fact]
    public void Metadata_is_written_as_frontmatter_that_reads_back()
    {
        var item = ZoteroWorld.Item("A \"quoted\": title", "bookSection", new
        {
            creators = new object[] { new { creatorType = "author", firstName = "Ada", lastName = "Lovelace" }, new { creatorType = "editor", name = "The Board" } },
            bookTitle = "Collected", date = "1843", ISBN = "0486437396", url = "javascript:alert(1)",
        });
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item), shared: false);
        var values = Frontmatter.Read(text).Values;
        Assert.Equal("A \"quoted\": title", values["title"]);
        Assert.Equal(["Lovelace, Ada"], ((IReadOnlyList<object?>)values["authors"]!).Cast<string>());
        Assert.Equal("Book section", values["item-type"]);
        Assert.Equal("Collected", values["publication"]);
        Assert.Equal("9780486437392", values["isbn"]);
        Assert.False(values.ContainsKey("url"));
        Assert.Contains("From Zotero: Lovelace, 1843.", text);
    }

    [Fact]
    public void The_pdf_line_and_linked_urls_are_attachment_lines()
    {
        var link = ZoteroWorld.Child("LLLLLLL1", "attachment", "ABCD2345", new { linkMode = "linked_url", title = "Preprint [v2]", url = "https://arxiv.org/pdf/1" });
        var bad = ZoteroWorld.Child("LLLLLLL2", "attachment", "ABCD2345", new { linkMode = "linked_url", title = "Nasty", url = "javascript:alert(1)" });
        var item = ZoteroWorld.Item("Paper", children: [link, bad]);

        var stored = ZoteroNote.Compose(ZoteroWorld.Source(item, pdfPath: "/Papers/A B.pdf"), shared: false);
        Assert.Contains("- [PDF](/Papers/A%20B.pdf)\n- [Preprint \\[v2\\]](https://arxiv.org/pdf/1)\n", stored);
        Assert.DoesNotContain("javascript", stored);

        var left = ZoteroNote.Compose(ZoteroWorld.Source(item, pdfLine: "No PDF in Zotero's storage"), shared: false);
        Assert.Contains("- No PDF in Zotero's storage\n- [Preprint", left);
    }

    [Theory]
    [InlineData("https://www.zotero.org/anna/items/ABCD2345", "(https://www.zotero.org/anna/items/ABCD2345)")]
    [InlineData("zotero://select/library/items/ABCD2345", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("javascript:alert(1)", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("http://example.org/x", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("https://example.org/a\n---\ninjected: 1", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("https://zotero.org/anna/items/ABCD2345", "(https://zotero.org/anna/items/ABCD2345)")]
    [InlineData("https://evil.example/anna/items/ABCD2345", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("https://zotero.org.evil.example/x", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("https://notzotero.org/x", "(zotero://select/library/items/ABCD2345)")]
    [InlineData("https://user@evil.example/x", "(zotero://select/library/items/ABCD2345)")]
    public void Address_is_https_on_zotero_org_or_the_zotero_scheme(string address, string link)
    {
        var source = ZoteroWorld.Source(ZoteroWorld.Item("Paper")) with { Address = address };
        var text = ZoteroNote.Compose(source, shared: false);
        Assert.Contains("[Open in Zotero ↗]" + link, text);
        Assert.Equal(link[1..^1], ZoteroNote.OpenAddress(source));
        Assert.DoesNotContain("injected", text);
        Assert.DoesNotContain("javascript", text);
    }

    [Fact]
    public void Shared_drops_a_child_tagged_private_even_when_the_block_does_not_list_it()
    {
        var secret = Annotation("AAAAAAA1", "secret quote", tags: "PRIVATE");
        var note = ZoteroWorld.Child("NNNNNNN1", "note", "ABCD2345", new { note = "<p>secret note</p>", tags = new[] { new { tag = "Private" } } });
        var item = ZoteroWorld.Item("Paper", children: [secret, note]);
        var source = ZoteroWorld.Source(item) with { Blocks = [ZoteroWorld.Block("Anna", [secret], [note])] };
        Assert.DoesNotContain("secret", ZoteroNote.Compose(source, shared: true));
        Assert.Contains("secret quote", ZoteroNote.Compose(source, shared: false));
    }

    [Fact]
    public void Lines_that_would_make_a_heading_or_a_rule_are_escaped()
    {
        var a = Annotation("AAAAAAA1", "quote", "comment\n---\n===\n- - -\nplain");
        var text = ZoteroNote.Compose(ZoteroWorld.Source(ZoteroWorld.Item("Paper", children: [a])), shared: false);
        Assert.Contains("comment\n\\---\n\\===\n\\- - -\nplain", text);
        Assert.Contains("a\n\\---\nb", ZoteroHtml.ToMarkdown("<p>a<br>---<br>b</p>").Replace("  \n", "\n"));
    }

    [Fact]
    public void Every_child_attachment_has_a_line()
    {
        var pdf = ZoteroWorld.Child("PPPPPPP1", "attachment", "ABCD2345", new { linkMode = "imported_file", contentType = "application/pdf", title = "PDF" });
        var second = ZoteroWorld.Child("PPPPPPP2", "attachment", "ABCD2345", new { linkMode = "imported_file", contentType = "application/pdf", title = "Supplement" });
        var other = ZoteroWorld.Child("PPPPPPP3", "attachment", "ABCD2345", new { linkMode = "imported_url", contentType = "text/html", title = "Snapshot" });
        var item = ZoteroWorld.Item("Paper", children: [pdf, second, other]);
        var text = ZoteroNote.Compose(ZoteroWorld.Source(item, pdfPath: "/Papers/A.pdf"), shared: false);
        Assert.Contains("- [PDF](/Papers/A.pdf)\n- Supplement\n- Snapshot\n", text);
    }
}
