// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.External;

namespace Kumbu.Core.Tests.External;

/// <summary>Which source an input of <c>external</c> names (external notes design §7): a link or an id tells, words and titles don't.</summary>
public class ExternalInputTests
{
    [Theory]
    [InlineData("https://de.wikipedia.org/wiki/Weimar", "wikipedia")]
    [InlineData("https://en.m.wikipedia.org/wiki/Friedrich_Schiller", "wikipedia")]
    [InlineData("https://www.wikidata.org/wiki/Q22670", "wikipedia")]
    [InlineData("https://wikidata.org/wiki/Q22670", "wikipedia")]
    [InlineData("Q22670", "wikipedia")]
    [InlineData("10.1000/xyz123", "zotero")]
    [InlineData("https://doi.org/10.1000/xyz123", "zotero")]
    [InlineData("https://www.zotero.org/groups/12345/items/ABCD2345", "zotero")]
    [InlineData("zotero://select/library/items/ABCD2345", "zotero")]
    [InlineData("users/101/ABCD2345", "zotero")]
    [InlineData("groups/12345/items/ABCD2345", "zotero")]
    [InlineData("users/0/ABCD2345", null)]
    [InlineData("Friedrich Schiller", null)]
    [InlineData("Weimar", null)]
    [InlineData("https://example.org/wiki/Weimar", null)]
    [InlineData("https://www.wikidata.org/wiki/Property:P31", null)]
    [InlineData("https://doi.org/about", null)]
    [InlineData("10.12/x", null)]
    [InlineData("abcd2345", null)]
    [InlineData("q22670", null)]
    [InlineData("https://de.wikipedia.org.evil.example/wiki/X", null)]
    public void Detect_names_the_source_an_input_is_of(string input, string? source) =>
        Assert.Equal(source, ExternalInput.Detect(input));

    /// <summary>A bare key is eight capitals or digits, as a word in capitals or a date may be too: it tells the source
    /// only where Zotero is offered.</summary>
    [Theory]
    [InlineData("ABCD2345", true)]
    [InlineData("NAPOLEON", true)]
    [InlineData("abcd2345", false)]
    [InlineData("ABCD234", false)]
    public void A_bare_zotero_key_is_eight_capitals_or_digits(string input, bool key)
    {
        Assert.Equal(key, ExternalInput.IsZoteroKey(input));
        Assert.Null(ExternalInput.Detect(input));
    }
}
