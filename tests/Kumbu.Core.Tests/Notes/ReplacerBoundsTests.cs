// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Notes;

/// <summary>What a replace may hold: the length of its texts, what its matches come to, and which previews leave a plan,
/// for whom.</summary>
public class ReplacerBoundsTests
{
    private static readonly string Long = string.Concat(Enumerable.Repeat("Hecate walks the crossroads at night. ", 2_000));

    private readonly InMemoryNoteStore _store = new(
        ("/Work/a.md", "Hecate is the plan.\n"),
        ("/Work/long.md", Long + "\n"));

    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));
    private readonly Plans.Store _plans = new();

    private static CancellationToken Ct => CancellationToken.None;

    private Replacer For(string account) => new(_store, _time, new Plans(_plans, account), new FixedCaller(Writers.Dev));

    private static string Plan(ShellResult preview) =>
        preview.Output.Split('\n').Single(l => l.StartsWith("plan: ", StringComparison.Ordinal))["plan: ".Length..];

    [Fact]
    public async Task A_regular_expression_longer_than_the_bound_is_refused_before_it_is_built()
    {
        var pattern = string.Join('|', Enumerable.Range(0, 300).Select(i => $"w{i}"));

        var result = await For("alice").RunAsync("/Work", pattern, "x", false, null, Ct, regex: true);

        Assert.True(result.IsError);
        Assert.Equal("replace: old_text is longer than 1,000 characters, the limit for a regular expression", result.Output);
    }

    [Fact]
    public async Task Texts_longer_than_the_bound_are_refused()
    {
        var find = await For("alice").RunAsync("/Work", new string('a', Replacer.MaxText + 1), "x", false, null, Ct);
        var replace = await For("alice").RunAsync("/Work", "Hecate", new string('a', Replacer.MaxText + 1), false, null, Ct);

        Assert.Equal("replace: old_text is longer than 10,000 characters", find.Output);
        Assert.Equal("replace: new_text is longer than 10,000 characters", replace.Output);
    }

    [Fact]
    public async Task A_replacement_that_repeats_a_long_match_is_refused_and_keeps_no_plan()
    {
        // About 76,000 characters matched once, repeated 60 times: 4.5 million.
        var replacement = string.Concat(Enumerable.Repeat("$&", 60));

        var result = await For("alice").RunAsync("/Work/long.md", "^.+$", replacement, false, null, Ct, regex: true);

        Assert.True(result.IsError);
        Assert.Equal("replace: the matches below /Work/long.md and what replaces them come to more than 4 million characters, too many for one replace; narrow the path or shorten new_text", result.Output);
        Assert.Equal(0, _plans.Held());
    }

    [Fact]
    public async Task A_replacement_that_fits_is_previewed_and_applied()
    {
        var replacer = For("alice");

        var options = new ReplaceOptions(false, true, false);
        var (preview, _) = await replacer.PreviewAsync("/Work/long.md", "^.+$", "$&$&", options, Ct);
        var (applied, error, _) = await replacer.ApplyAsync("/Work/long.md", "^.+$", "$&$&", options, preview!.Plan!, null, null, Ct);

        Assert.Null(error);
        Assert.Equal(1, applied!.Replaced);
        Assert.Equal(Long + Long + "\n", await _store.ReadAsync(Kumbu.Core.Paths.VaultPath.Root.Child("Work").Child("long.md"), Ct));
    }

    [Fact]
    public async Task A_preview_refused_as_too_long_to_show_keeps_no_plan()
    {
        // One match the tool's excerpt would print whole: longer than the shell's output.
        var result = await For("alice").RunAsync("/Work/long.md", "^.+$", "short", false, null, Ct, regex: true);

        Assert.True(result.IsError);
        Assert.Contains("too many for one preview", result.Output, StringComparison.Ordinal);
        Assert.Equal(0, _plans.Held());
    }

    [Fact]
    public async Task A_plan_is_only_its_own_accounts()
    {
        var preview = await For("alice").RunAsync("/Work/a.md", "Hecate", "Selene", false, null, Ct);
        var plan = Plan(preview);

        var stranger = await For("mallory").RunAsync("/Work/a.md", "Hecate", "Selene", false, plan, Ct);
        var owner = await For("alice").RunAsync("/Work/a.md", "Hecate", "Selene", false, plan, Ct);

        Assert.StartsWith("replace: unknown or expired plan", stranger.Output, StringComparison.Ordinal);
        Assert.False(owner.IsError, owner.Output);
    }

    [Fact]
    public async Task The_web_apps_preview_keeps_its_plan_for_its_account_only()
    {
        var (preview, _) = await For("alice").PreviewAsync("/Work/a.md", "Hecate", "Selene", new ReplaceOptions(false, false, false), Ct);

        Assert.True(_plans.Held("alice") > 0);
        Assert.Equal(0, _plans.Held("mallory"));
        var (_, error, _) = await For("mallory").ApplyAsync("/Work/a.md", "Hecate", "Selene", new ReplaceOptions(false, false, false), preview!.Plan!, null, null, Ct);
        Assert.StartsWith("replace: unknown or expired plan", error!.Output, StringComparison.Ordinal);
    }
}
