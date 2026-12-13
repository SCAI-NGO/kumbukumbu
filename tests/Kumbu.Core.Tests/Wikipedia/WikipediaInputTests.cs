// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Tests.Wikipedia;

public class WikipediaInputTests
{
    [Theory]
    [InlineData("https://de.wikipedia.org/wiki/Friedrich_Schiller", "de", "Friedrich Schiller")]
    [InlineData("https://en.m.wikipedia.org/wiki/Friedrich_Schiller#Life", "en", "Friedrich Schiller")]
    [InlineData("https://de.wikipedia.org/w/index.php?title=Friedrich_Schiller&oldid=1", "de", "Friedrich Schiller")]
    [InlineData("https://de.wikipedia.org/wiki/Gr%C3%BCne", "de", "Grüne")]
    [InlineData("https://DE.Wikipedia.org/wiki/Gr%C3%BCne", "de", "Grüne")]
    [InlineData("https://fi.wikipedia.org/wiki/Tietokone", "fi", "Tietokone")]
    [InlineData("https://be-tarask.wikipedia.org/wiki/Мінск", "be-tarask", "Мінск")]
    [InlineData("https://zh-min-nan.m.wikipedia.org/wiki/Tâi-oân", "zh-min-nan", "Tâi-oân")]
    [InlineData("https://en.wikipedia.org/wiki/Star_Trek:_Discovery", "en", "Star Trek: Discovery")]
    [InlineData("https://en.wikipedia.org/wiki/AC/DC", "en", "AC/DC")]
    public void An_article_link_names_its_language_and_title(string text, string language, string title)
    {
        Assert.Equal(new WikipediaInput.Article(language, title), WikipediaInput.Parse(text));
    }

    [Theory]
    [InlineData("https://www.wikidata.org/wiki/Q22670", "Q22670")]
    [InlineData("https://www.wikidata.org/entity/Q22670", "Q22670")]
    [InlineData("Q22670", "Q22670")]
    [InlineData("q22670", "Q22670")]
    [InlineData(" Q22670 ", "Q22670")]
    public void An_item_link_or_id_names_the_item(string text, string id)
    {
        Assert.Equal(new WikipediaInput.Item(id), WikipediaInput.Parse(text));
    }

    [Theory]
    [InlineData("Friedrich_Schiller", "Friedrich Schiller")]
    [InlineData(" Friedrich Schiller ", "Friedrich Schiller")]
    [InlineData("Star Trek: Discovery", "Star Trek: Discovery")]
    [InlineData("Gr%C3%BCne", "Grüne")]
    public void Plain_text_is_a_title(string text, string title)
    {
        Assert.Equal(new WikipediaInput.Title(title), WikipediaInput.Parse(text));
    }

    [Theory]
    [InlineData("http://de.wikipedia.org/wiki/X")]
    [InlineData("https://evil.example/wiki/X")]
    [InlineData("https://de.wikipedia.org.evil.example/wiki/X")]
    [InlineData("https://evil.example/de.wikipedia.org/wiki/X")]
    [InlineData("https://xx-invalid.wikipedia.org/wiki/X")]
    [InlineData("https://tlh.wikipedia.org/wiki/X")]
    [InlineData("https://..wikipedia.org/wiki/X")]
    [InlineData("https://user@de.wikipedia.org/wiki/X")]
    [InlineData("https://de.wikipedia.org/wiki/")]
    [InlineData("https://de.wikipedia.org/")]
    [InlineData("https://de.wikipedia.org/w/index.php?oldid=1")]
    [InlineData("https://de.wikipedia.org/wiki/Datei:X.jpg")]
    [InlineData("https://en.wikipedia.org/wiki/File:X.jpg")]
    [InlineData("https://en.wikipedia.org/wiki/Special:Random")]
    [InlineData("https://en.wikipedia.org/wiki/Category:Physics")]
    [InlineData("https://en.wikipedia.org/wiki/Talk:Physics")]
    [InlineData("https://en.wikipedia.org/wiki/User_talk:Someone")]
    [InlineData("https://www.wikidata.org/wiki/Special:Search")]
    [InlineData("https://www.wikidata.org/wiki/Property:P31")]
    [InlineData("https://www.wikidata.org/w/index.php?title=Q1")]
    [InlineData("https://www.wikidata.org/wiki/Q")]
    [InlineData("https://www.wikidata.org/wiki/Q12x")]
    [InlineData("Datei:X.jpg")]
    [InlineData("File:X.jpg")]
    [InlineData("Special:Random")]
    [InlineData("Kategorie:Physik")]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("#Life")]
    public void Anything_else_is_refused(string text)
    {
        Assert.Null(WikipediaInput.Parse(text));
    }

    [Fact]
    public void A_title_over_255_bytes_of_UTF8_is_refused()
    {
        Assert.NotNull(WikipediaInput.Parse(new string('a', 255)));
        Assert.Null(WikipediaInput.Parse(new string('a', 256)));
        // 128 two-byte letters are 256 bytes, though only 128 characters.
        Assert.Null(WikipediaInput.Parse(new string('ü', 128)));
        Assert.NotNull(WikipediaInput.Parse(new string('ü', 127)));
        Assert.Null(WikipediaInput.Parse("https://de.wikipedia.org/wiki/" + new string('a', 256)));
    }

    [Fact]
    public void The_first_letter_is_uppercased_as_MediaWiki_does()
    {
        Assert.Equal(new WikipediaInput.Title("Friedrich schiller"), WikipediaInput.Parse("friedrich schiller"));
    }

    [Fact]
    public void A_title_may_not_hold_control_characters()
    {
        Assert.Null(WikipediaInput.Parse("a\u0000b"));
        Assert.Null(WikipediaInput.Parse("https://de.wikipedia.org/wiki/a%00b"));
    }

    [Fact]
    public void Language_codes_are_the_known_ones_only()
    {
        Assert.True(WikipediaLanguages.IsKnown("de"));
        Assert.True(WikipediaLanguages.IsKnown("fi"));
        Assert.True(WikipediaLanguages.IsKnown("be-tarask"));
        Assert.True(WikipediaLanguages.IsKnown("zh-min-nan"));
        Assert.False(WikipediaLanguages.IsKnown("tlh"));
        Assert.False(WikipediaLanguages.IsKnown("../"));
        Assert.False(WikipediaLanguages.IsKnown(""));
        Assert.False(WikipediaLanguages.IsKnown("DE"));
        Assert.Contains("simple", WikipediaLanguages.All);
        Assert.Equal(WikipediaLanguages.All.Count, WikipediaLanguages.All.Distinct().Count());
    }
}
