// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Tests.Wikipedia;

public class RelinkerTests
{
    private static string? Vault(string language, string title) => (language, title) switch
    {
        ("de", "Weimar") => "/Places/Weimar.md",
        ("en", "Mercury (planet)") => "/Space/Mercury (planet).md",
        ("de", "Grüne") => "/Parteien/Grüne.md",
        _ => null,
    };

    [Fact]
    public void A_link_to_an_article_in_the_vault_becomes_its_path()
    {
        Assert.Equal("Er starb in [Weimar](/Places/Weimar.md).", Relinker.Apply("Er starb in [Weimar](https://de.wikipedia.org/wiki/Weimar).", Vault));
    }

    [Fact]
    public void A_link_to_an_article_not_in_the_vault_stays_external()
    {
        const string Body = "Er starb in [Weimar](https://en.wikipedia.org/wiki/Weimar) bei [Jena](https://de.wikipedia.org/wiki/Jena).";

        Assert.Equal(Body, Relinker.Apply(Body, Vault));
    }

    [Theory]
    [InlineData("[M](https://en.wikipedia.org/wiki/Mercury_%28planet%29)", "[M](/Space/Mercury%20%28planet%29.md)")]
    [InlineData("[G](https://de.wikipedia.org/wiki/Grüne)", "[G](/Parteien/Grüne.md)")]
    [InlineData("[G](https://de.wikipedia.org/wiki/Gr%C3%BCne)", "[G](/Parteien/Grüne.md)")]
    [InlineData("[W](https://de.wikipedia.org/wiki/Weimar#Geschichte)", "[W](/Places/Weimar.md)")]
    [InlineData("- *[W](https://de.wikipedia.org/wiki/Weimar)*, [J](https://de.wikipedia.org/wiki/Jena)", "- *[W](/Places/Weimar.md)*, [J](https://de.wikipedia.org/wiki/Jena)")]
    public void Titles_are_decoded_and_paths_encoded(string body, string relinked)
    {
        Assert.Equal(relinked, Relinker.Apply(body, Vault));
    }

    [Fact]
    public void Images_and_other_hosts_are_left_alone()
    {
        const string Body = "[Image: Weimar](https://commons.wikimedia.org/wiki/File:Weimar.jpg) [W](https://de.wikipedia.org.evil.example/wiki/Weimar)";

        Assert.Equal(Body, Relinker.Apply(Body, Vault));
    }

    [Fact]
    public void Converted_links_come_back_to_their_titles()
    {
        var seen = new List<(string, string)>();

        Relinker.Apply("[a](https://en.wikipedia.org/wiki/What%3F_%28film%29#Plot) [b](https://en.wikipedia.org/wiki/A_%22quoted%22_%5Bx%5D) [c](https://en.wikipedia.org/wiki/AC/DC)",
            (language, title) =>
            {
                seen.Add((language, title));
                return null;
            });

        Assert.Equal([("en", "What? (film)"), ("en", "A \"quoted\" [x]"), ("en", "AC/DC")], seen);
    }
}
