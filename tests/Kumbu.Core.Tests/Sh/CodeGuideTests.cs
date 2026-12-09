// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>help --code</c>: the programming guide for agents (ADR 0151), one text behind both ways in.</summary>
public partial class CodeGuideTests
{
    private static Task<ShellResult> Run(string line) => TestShell.Of().RunAsync(line, CancellationToken.None);

    [Theory]
    [InlineData("help --code")]
    [InlineData("help code")]
    public async Task Both_ways_in_give_the_guide(string line)
    {
        var result = await Run(line);
        Assert.False(result.IsError);
        Assert.Equal(CodeGuide.Text, result.Output);
        Assert.StartsWith("code: programming in Kumbu², for agents", result.Output);
    }

    [Fact]
    public async Task The_list_and_the_tool_description_point_to_it()
    {
        var help = (await Run("help")).Output;
        Assert.Contains("To find out how to program in Kumbu² (tables, queries, Python, import filters): help --code", help);
        Assert.Contains("Topics: tour, checkpoints, attachments, archive, code (help <topic>)", help);
        Assert.Contains("help --code: how to program in Kumbu²", Manual.ToolDescription);
    }

    [Theory]
    [InlineData("help --cod")]
    [InlineData("help --code rg")]
    public async Task Other_options_are_still_refused(string line) => Assert.True((await Run(line)).IsError);

    [Fact]
    public void Names_everything_the_python_module_offers()
    {
        // The module's __all__ is what a block may use: each name must be in the guide as kumbu.<name>.
        var source = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Sh", "kumbu.py"));
        var all = AllList().Match(source);
        Assert.True(all.Success, "kumbu.py has no __all__");
        var names = Quoted().Matches(all.Groups[1].Value).Select(m => m.Groups[1].Value).ToList();
        Assert.Contains("chart", names);
        Assert.All(names, n => Assert.True(CodeGuide.Text.Contains($"kumbu.{n}", StringComparison.Ordinal), $"the guide doesn't name kumbu.{n}"));
    }

    [GeneratedRegex(@"__all__ = \[(.*?)\]", RegexOptions.Singleline)]
    private static partial Regex AllList();

    [GeneratedRegex("\"(\\w+)\"")]
    private static partial Regex Quoted();
}
