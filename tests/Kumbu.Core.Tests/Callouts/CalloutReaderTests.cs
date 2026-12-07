// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Callouts;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Tests.Callouts;

/// <summary>A callout's body: the quote's lines after its first, up to its end.</summary>
public class CalloutReaderTests
{
    private static IReadOnlyList<string> Body(string text, int index = 0)
    {
        var lines = Lines.Split(text);
        return CalloutReader.Body(lines, CalloutReader.Read(lines).Callouts[index]);
    }

    [Fact]
    public void Reads_the_quote_up_to_its_end()
    {
        Assert.Equal(["Is that the hot side?", "", "@bob, check"],
            Body("Text.\n\n> [!comment] \"ran at 690\"\n> Is that the hot side?\n>\n>   @bob, check\n\nAfter.\n> Another quote\n"));
    }

    [Fact]
    public void Stops_at_the_next_callout_and_keeps_a_nested_ones_depth()
    {
        Assert.Equal(["First"], Body("> [!comment]\n> First\n> [!tip] Next\n> Tip\n"));
        Assert.Equal(["Inner", "> deeper"], Body("> [!note]\n> > [!comment] x\n> > Inner\n> > > deeper\n> Outer\n", 1));
    }

    [Fact]
    public void A_callout_on_the_last_line_has_no_body() => Assert.Empty(Body("> [!comment]"));
}
