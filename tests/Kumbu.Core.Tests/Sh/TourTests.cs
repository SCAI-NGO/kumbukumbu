// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Calendar;
using Kumbu.Core.Links;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Skills;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>tour</c>: one text written by hand, which fails the build when it leaves out something an agent meets
/// (callouts and tour design §3.5).</summary>
public class TourTests
{
    private static Task<ShellResult> Run(string line) => TestShell.Of(("/Work/a.md", "a\n")).RunAsync(line, CancellationToken.None);

    // Read by the query parser and the board, which keep no shared constant for them.
    private static readonly string[] OtherKeys = ["due", "type", "params", "meaning", "aliases", "tags"];

    // The callout types the server or a system skill acts on.
    private static readonly string[] CalloutTypes = ["question", "answer", "inferred"];

    // Registered only where the server can read pixels; the test shell has none.
    private static readonly string[] PixelCommands = ["img", "pdf", "pdfimages"];

    private static async Task<IReadOnlyList<string>> CommandsAsync()
    {
        var help = (await Run("help")).Output.Split('\n');
        var listed = help.SkipWhile(l => l != "Commands:").Skip(1).TakeWhile(l => l.StartsWith("  ", StringComparison.Ordinal))
            .Where(l => l[2] != ' ').Select(l => l.Trim().Split(' ')[0]);
        return [.. listed.Concat(PixelCommands).Distinct()];
    }

    private static bool Named(string word) =>
        Tour.Text.Contains($"`{word}`", StringComparison.Ordinal) || Tour.Text.Contains($"`{word} ", StringComparison.Ordinal)
        || Tour.Text.Contains($"`{word}:", StringComparison.Ordinal) || Tour.Text.Contains($"help {word}", StringComparison.Ordinal)
        || Tour.Text.Contains($"skills cat {word}", StringComparison.Ordinal) || Tour.Text.Contains($"[!{word}]", StringComparison.Ordinal);

    [Fact]
    public async Task Names_every_command()
    {
        var commands = await CommandsAsync();
        Assert.Contains("callouts", commands);
        Assert.Contains("tour", commands);
        Assert.All(commands, c => Assert.True(Named(c), $"the tour doesn't name the command {c}"));
    }

    [Fact]
    public void Names_every_topic() =>
        Assert.All(Help.TopicNames, t => Assert.True(Named(t) || Tour.Text.Contains(t, StringComparison.Ordinal), $"the tour doesn't name the topic {t}"));

    [Fact]
    public void Names_every_system_skill() =>
        Assert.All(SystemSkills.All, s => Assert.True(Tour.Text.Contains($"skills cat {s.Name}", StringComparison.Ordinal), $"the tour doesn't name the skill {s.Name}"));

    [Fact]
    public void Names_every_frontmatter_key_the_server_reads() =>
        Assert.All([.. CalendarKeys.Names, .. PropertyTexts.Defaults, NotRelated.Key, .. OtherKeys], k => Assert.True(Named(k), $"the tour doesn't name the key {k}"));

    [Fact]
    public void Names_every_callout_type_that_does_something() =>
        Assert.All(CalloutTypes, t => Assert.True(Named(t), $"the tour doesn't name the callout type {t}"));

    [Fact]
    public void Names_every_data_file_type_write_takes() =>
        Assert.All(AttachmentFormat.DataExtensions, e => Assert.True(Tour.Text.Contains(e, StringComparison.Ordinal), $"the tour doesn't name the data file type {e}"));

    [Fact]
    public void Names_the_table_settings() =>
        Assert.All(["<!-- kumbu:table", "formats", "formulas", "summaries"], k => Assert.True(Tour.Text.Contains(k, StringComparison.Ordinal), $"the tour doesn't name {k}"));

    [Fact]
    public void Stays_within_its_budget() => Assert.True(Tour.Text.Length / 4 < 1_800, $"{Tour.Text.Length / 4} tokens");

    [Fact]
    public async Task Prints_the_text_and_takes_no_arguments()
    {
        Assert.Equal(ShellResult.Ok(Tour.Text), await Run("tour"));
        Assert.True((await Run("tour /Work")).IsError);
    }

    [Fact]
    public async Task Help_starts_with_the_way_to_it_and_ends_with_the_topics()
    {
        var help = (await Run("help")).Output;
        Assert.StartsWith("New here? 'tour' shows how Kumbu² fits together.\n", help);
        Assert.EndsWith("Topics: tour, checkpoints, attachments, archive, code (help <topic>)", help.TrimEnd());
    }

    [Fact]
    public void The_server_instructions_point_to_it() =>
        Assert.EndsWith("New to this Kumbu² or asked what it can do: run `sh tour`.", ServerInstructions.Text);
}
