// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Callouts;

namespace Kumbu.Core.Tests.Callouts;

/// <summary>The mention rules of the teamwork design §1.3.</summary>
public class MentionsTests
{
    [Theory]
    [InlineData("@bob, could you check?", "bob")]
    [InlineData("Ask (@bob) first", "bob")]
    [InlineData("Is that @Bob.Smith.", "bob.smith")]
    [InlineData("Thanks @bob-", "bob")]
    [InlineData("@a_b-c.d", "a_b-c.d")]
    [InlineData("Über @Jürgen", "jürgen")]
    [InlineData("re-@bob", "bob")]
    public void Finds_a_mention(string text, string handle) => Assert.Equal([handle], Mentions.Find(text));

    [Theory]
    [InlineData("mail a@b.c")]
    [InlineData("x_@bob")]
    [InlineData("1@bob")]
    [InlineData("@@bob")]
    [InlineData(".@bob")]
    [InlineData("just @ alone")]
    [InlineData("@. or @-")]
    public void Finds_none(string text) => Assert.Empty(Mentions.Find(text));

    [Fact]
    public void Takes_at_most_64_characters()
    {
        Assert.Equal([new string('a', 64)], Mentions.Find("@" + new string('a', 64)));
        Assert.Empty(Mentions.Find("@" + new string('a', 65)));
        // A trailing dot doesn't count towards the length.
        Assert.Equal([new string('a', 64)], Mentions.Find("@" + new string('a', 64) + "."));
    }

    [Fact]
    public void Folds_Unicode_forms_and_case()
    {
        // Fullwidth letters and a decomposed ü fold to what is typed on a keyboard.
        Assert.Equal(["bob"], Mentions.Find("@ＢＯＢ"));
        Assert.Equal(["jürgen"], Mentions.Find("@Jürgen"));
    }

    [Fact]
    public void A_name_is_its_handle_without_spaces()
    {
        Assert.Equal("bobsmith", Mentions.Handle("Bob Smith"));
        Assert.Equal("bob", Mentions.Handle(" ＢＯＢ "));
    }

    [Fact]
    public void Names_matches_any_of_the_names()
    {
        Assert.True(Mentions.Names(["Looks good", "@BobSmith, check?"], ["bob", "Bob Smith"]));
        Assert.False(Mentions.Names(["@bobby"], ["bob"]));
        Assert.False(Mentions.Names(["@bob"], []));
        // A name with nothing left names no one.
        Assert.False(Mentions.Names(["@"], [" "]));
    }
}
