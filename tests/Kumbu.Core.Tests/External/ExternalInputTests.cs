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
    [InlineData("ABCD2345", "zotero")]
    [InlineData("Friedrich Schiller", null)]
    [InlineData("Weimar", null)]
    [InlineData("https://example.org/wiki/Weimar", null)]
    [InlineData("https://www.wikidata.org/wiki/Property:P31", null)]
    [InlineData("https://doi.org/about", null)]
    [InlineData("10.12/x", null)]
    [InlineData("abcd2345", null)]
    public void Detect_names_the_source_an_input_is_of(string input, string? source) =>
        Assert.Equal(source, ExternalInput.Detect(input));
}
