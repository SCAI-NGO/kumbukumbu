// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Api;

/// <summary>Links by web address across vaults (links across vaults design): who sees them, what a move does to them, and
/// that nobody learns of a vault that isn't theirs.</summary>
[Collection("app")]
public sealed class VaultLinkApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string At(string id, string path) => $"{RestClient.Origin}/n/{id}/{path}";

    private static RestClient In(RestClient user, string vault) => RestClient.Existing(user.Api, user.User, user.UserKey, user.Session, vault);

    /// <summary>A person with the vaults Work and Home.</summary>
    private async Task<(RestClient Work, RestClient Home)> TwoVaultsAsync()
    {
        var work = await RestClient.NewAsync(app.PublicApi, "Work");
        using var created = await work.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Home" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (work, In(work, "Home"));
    }

    private static async Task<string> KeyAsync(RestClient user, params (string Vault, KeyRight Right)[] rights) =>
        (await user.Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, $"Claude {Guid.NewGuid():N}"[..14], rights.ToDictionary(r => r.Vault, r => r.Right), Ct)).Key;

    private static async Task<string[]> BacklinksAsync(RestClient user, string path)
    {
        using var response = await user.GetAsync(user.Url(path, "backlinks"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return [.. (await RestClient.JsonAsync(response)).AsArray().Select(b => $"{b!["path"]}:{b["line"]}")];
    }

    private static async Task<string?> MovedAsync(RestClient user, string vault, string path)
    {
        using var response = await user.GetAsync($"/api/moved/{vault}/{path}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response))["path"]?.GetValue<string>();
    }

    private static async Task MoveAsync(RestClient user, string from, string to)
    {
        using var response = await user.SendAsync(HttpMethod.Post, "/api/move", new { from, to });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static async Task<string> TextAsync(RestClient user, string path) => (await user.ReadAsync(path))["content"]!.GetValue<string>();

    [Fact]
    public async Task A_members_backlinks_name_her_own_vaults_and_the_owner_never_hears_of_them()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        await owner.CreateAsync("plan.md", "Plan\n");
        var id = await owner.VaultIdAsync();
        var member = await RestClient.NewAsync(app.PublicApi, "Diary");
        await owner.ShareWithAsync(member, "Team");
        await member.CreateAsync("today.md", $"[Plan]({At(id, "plan.md")})\n");
        await In(member, "Team").CreateAsync("list.md", $"{At(await member.VaultIdAsync(), "today.md")}\n{At(id, "plan.md")}\n");

        Assert.Equal(["/Team/list.md:2", "/Diary/today.md:1"], await BacklinksAsync(In(member, "Team"), "plan.md"));
        Assert.Equal(["/Work/list.md:2"], await BacklinksAsync(owner, "plan.md"));

        // The address stands in the text for everyone; where it leads is only for who can open it.
        var ownerKey = await KeyAsync(owner, (id, KeyRight.Read));
        var (_, links) = await owner.ShAsync("links /Work/list.md", ownerKey);
        Assert.Equal($"2: {At(id, "plan.md")} → /Work/plan.md", links.TrimEnd());
    }

    [Fact]
    public async Task A_key_for_one_vault_learns_of_no_other()
    {
        var (work, home) = await TwoVaultsAsync();
        var (workId, homeId) = (await work.VaultIdAsync(), await home.VaultIdAsync());
        await work.CreateAsync("plan.md", $"See {At(homeId, "diary.md")}\n");
        await home.CreateAsync("diary.md", $"{At(workId, "plan.md")}\n");
        var one = await KeyAsync(work, (workId, KeyRight.Write));
        var both = await KeyAsync(work, (workId, KeyRight.Read), (homeId, KeyRight.Read));

        Assert.Equal("(no links)", (await work.ShAsync("links /Work/plan.md", one)).Text.TrimEnd());
        Assert.DoesNotContain("Home", (await work.ShAsync("backlinks /Work/plan.md", one)).Text, StringComparison.Ordinal);
        Assert.EndsWith("→ /Home/diary.md", (await work.ShAsync("links /Work/plan.md", both)).Text.TrimEnd(), StringComparison.Ordinal);
        Assert.Contains("/Home/diary.md:1:", (await work.ShAsync("backlinks /Work/plan.md", both)).Text, StringComparison.Ordinal);

        var said = (await work.ShAsync("mv /Work/plan.md /Work/p.md", one)).Text;
        Assert.DoesNotContain("Home", said, StringComparison.Ordinal);
        Assert.Equal($"{At(workId, "plan.md")}\n", await TextAsync(home, "diary.md"));
    }

    [Fact]
    public async Task A_move_rewrites_ones_own_vaults_and_leaves_shared_ones_to_the_moves_record()
    {
        var (work, home) = await TwoVaultsAsync();
        var id = await work.VaultIdAsync();
        await work.CreateAsync("plan.md", "Plan\n");
        await home.CreateAsync("diary.md", $"[Plan]({At(id, "plan.md")}#Goal)\n");
        var member = await RestClient.NewAsync(app.PublicApi, "Other");

        await MoveAsync(work, "/Work/plan.md", "/Work/My Plan.md");
        Assert.Equal($"[Plan]({At(id, "My%20Plan.md")}#Goal)\n", await TextAsync(home, "diary.md"));

        await home.ShareWithAsync(member, "Family", MemberRole.Read);
        await MoveAsync(work, "/Work/My Plan.md", "/Work/p.md");
        Assert.Equal($"[Plan]({At(id, "My%20Plan.md")}#Goal)\n", await TextAsync(home, "diary.md"));
        Assert.Equal(["/Home/diary.md:1"], await BacklinksAsync(work, "p.md"));
        Assert.Equal("/Work/p.md", await MovedAsync(work, "Work", "plan.md"));
        Assert.Equal("/Work/p.md", await MovedAsync(work, "Work", "p.md"));
    }

    [Fact]
    public async Task An_agent_that_may_only_read_the_other_vault_leaves_the_address_and_says_so()
    {
        var (work, home) = await TwoVaultsAsync();
        var (id, homeId) = (await work.VaultIdAsync(), await home.VaultIdAsync());
        await work.CreateAsync("plan.md", "Plan\n");
        await home.CreateAsync("diary.md", $"{At(id, "plan.md")}\n");
        var key = await KeyAsync(work, (id, KeyRight.Write), (homeId, KeyRight.Read));

        var (failed, said) = await work.ShAsync("mv /Work/plan.md /Work/p.md", key);

        Assert.False(failed);
        Assert.Contains("the old web address may still stand in /Home/diary.md", said, StringComparison.Ordinal);
        Assert.Equal($"{At(id, "plan.md")}\n", await TextAsync(home, "diary.md"));
    }

    [Fact]
    public async Task A_note_hidden_from_the_agent_is_kept_right_and_never_named()
    {
        var (work, home) = await TwoVaultsAsync();
        var (id, homeId) = (await work.VaultIdAsync(), await home.VaultIdAsync());
        await work.CreateAsync("plan.md", "Plan\n");
        await work.CreateAsync("secret.md", "Secret\n");
        await work.CreateAsync("list.md", $"{At(id, "secret.md")}\n");
        await home.CreateAsync("diary.md", $"{At(id, "plan.md")}\n");
        foreach (var path in new[] { "/Home/diary.md", "/Work/secret.md" })
        {
            using var marked = await work.SendAsync(HttpMethod.Put, "/api/protection", new { path, notForAi = true });
            Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        }

        var key = await KeyAsync(work, (id, KeyRight.Write), (homeId, KeyRight.Write));
        Assert.DoesNotContain("diary", (await work.ShAsync("backlinks /Work/plan.md", key)).Text, StringComparison.Ordinal);
        Assert.DoesNotContain("/Work/secret.md", (await work.ShAsync("links /Work/list.md", key)).Text, StringComparison.Ordinal);
        Assert.DoesNotContain("list.md", (await work.ShAsync("backlinks /Work/secret.md", key)).Text, StringComparison.Ordinal);

        var (_, said) = await work.ShAsync("mv /Work/plan.md /Work/p.md", key);

        Assert.DoesNotContain("diary", said, StringComparison.Ordinal);
        Assert.Contains("a note hidden from you", said, StringComparison.Ordinal);
        Assert.Equal($"{At(id, "p.md")}\n", await TextAsync(home, "diary.md"));
    }

    [Fact]
    public async Task An_agents_move_leaves_a_skill_alone_and_keeps_a_read_only_note_right()
    {
        var (work, home) = await TwoVaultsAsync();
        var (id, homeId) = (await work.VaultIdAsync(), await home.VaultIdAsync());
        await work.CreateAsync("plan.md", "Plan\n");
        var skill = $"---\nname: tidy\ndescription: x\n---\n{At(id, "plan.md")}\n";
        await home.CreateAsync("_skills/tidy/SKILL.md", skill);
        await home.CreateAsync("locked.md", $"{At(id, "plan.md")}\n");
        using (var marked = await work.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Home/locked.md", readOnly = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        var key = await KeyAsync(work, (id, KeyRight.Write), (homeId, KeyRight.Write));

        var (failed, said) = await work.ShAsync("mv /Work/plan.md /Work/p.md", key);

        Assert.False(failed);
        Assert.Contains("may still stand in /Home/_skills/tidy/SKILL.md", said, StringComparison.Ordinal);
        Assert.Equal(skill, await TextAsync(home, "_skills/tidy/SKILL.md"));
        Assert.Equal($"{At(id, "p.md")}\n", await TextAsync(home, "locked.md"));
        using var history = await home.GetAsync(home.Url("locked.md", "history"));
        Assert.Equal(2, (await RestClient.JsonAsync(history)).AsArray().Count);
    }

    [Fact]
    public async Task Moved_says_nothing_more_about_a_strange_vault_than_about_a_missing_note()
    {
        var (work, _) = await TwoVaultsAsync();
        var other = await RestClient.NewAsync(app.PublicApi, "Secret");
        await other.CreateAsync("a.md", "A\n");

        Assert.Null(await MovedAsync(work, "Work", "gone.md"));
        Assert.Null(await MovedAsync(work, "Secret", "a.md"));
        Assert.Null(await MovedAsync(work, "Nowhere", "a.md"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Two_notes_moved_one_after_the_other_into_a_shared_vault_link_again_and_its_members_never_hear_from_where(bool linkingFirst)
    {
        var (work, home) = await TwoVaultsAsync();
        var member = await RestClient.NewAsync(app.PublicApi, "Diary");
        await home.ShareWithAsync(member, "Team");
        await work.CreateAsync("Private/list.md", "[Plan](/Private/plan.md)\n");
        await work.CreateAsync("Private/plan.md", "Plan\n");
        var moves = new[] { ("/Work/Private/list.md", "/Home/list.md"), ("/Work/Private/plan.md", "/Home/Plans/plan.md") };

        foreach (var (from, to) in linkingFirst ? moves : [.. moves.Reverse()]) await MoveAsync(work, from, to);

        Assert.Equal("[Plan](/Plans/plan.md)\n", await TextAsync(home, "list.md"));
        var workId = await work.VaultIdAsync();
        foreach (var url in new[] { home.Url("Plans/plan.md"), home.Url("Plans/plan.md", "history"), "/api/vaults/Team/activity" })
        {
            using var response = await In(member, "Team").GetAsync(url.Replace("/Home/", "/Team/", StringComparison.Ordinal));
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var text = await response.Content.ReadAsStringAsync(Ct);
            Assert.DoesNotContain(workId, text, StringComparison.Ordinal);
            Assert.DoesNotContain("Private", text, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task A_note_hidden_from_the_agent_that_moves_its_target_is_mended_and_never_named()
    {
        var (work, home) = await TwoVaultsAsync();
        await work.CreateAsync("F/diary.md", "[Plan](/F/plan.md)\n");
        await work.CreateAsync("F/plan.md", "Plan\n");
        await MoveAsync(work, "/Work/F/diary.md", "/Home/diary.md");
        using (var marked = await work.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Home/diary.md", notForAi = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        var key = await KeyAsync(work, (await work.VaultIdAsync(), KeyRight.Write), (await home.VaultIdAsync(), KeyRight.Write));

        var (failed, said) = await work.ShAsync("mv /Work/F/plan.md /Home/G/plan.md", key);

        Assert.False(failed, said);
        Assert.EndsWith("; 1 link in a note hidden from you leads to it again", said.TrimEnd(), StringComparison.Ordinal);
        Assert.Equal("[Plan](/G/plan.md)\n", await TextAsync(home, "diary.md"));
    }

    [Fact]
    public async Task An_agent_is_not_led_to_a_note_hidden_from_it()
    {
        var (work, home) = await TwoVaultsAsync();
        await work.CreateAsync("F/list.md", "[Plan](/F/plan.md)\n");
        await work.CreateAsync("F/plan.md", "Plan\n");
        await MoveAsync(work, "/Work/F/plan.md", "/Home/Secret/plan.md");
        using (var marked = await work.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Home/Secret/plan.md", notForAi = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        var key = await KeyAsync(work, (await work.VaultIdAsync(), KeyRight.Write), (await home.VaultIdAsync(), KeyRight.Write));

        var (failed, said) = await work.ShAsync("mv /Work/F/list.md /Home/list.md", key);

        Assert.False(failed, said);
        Assert.Equal("[Plan](/F/plan.md)\n", await TextAsync(home, "list.md"));
    }

    [Fact]
    public async Task A_note_renamed_removed_and_restored_between_the_moves_is_still_found_and_what_had_its_place_is_not()
    {
        var (work, home) = await TwoVaultsAsync();
        await work.CreateAsync("list.md", "[Plan](/F/plan.md)\n");
        await work.CreateAsync("F/plan.md", "Plan\n");
        await work.CreateAsync("other.md", "Other\n");
        await MoveAsync(work, "/Work/list.md", "/Home/list.md");
        await MoveAsync(work, "/Work/F/plan.md", "/Work/G/plan.md");
        await MoveAsync(work, "/Work/other.md", "/Work/F/plan.md");
        var key = await KeyAsync(work, (await work.VaultIdAsync(), KeyRight.Write));
        Assert.False((await work.ShAsync("rm /Work/G/plan.md", key)).Item1);
        Assert.False((await work.ShAsync("restore /Work/G/plan.md", key)).Item1);

        await MoveAsync(work, "/Work/F/plan.md", "/Home/other.md");
        Assert.Equal("[Plan](/F/plan.md)\n", await TextAsync(home, "list.md"));
        await MoveAsync(work, "/Work/G/plan.md", "/Home/H/plan.md");
        Assert.Equal("[Plan](/H/plan.md)\n", await TextAsync(home, "list.md"));
    }
}
