// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>
/// Not for AI (ADR 0144): the owner marks a vault for everyone, sealed in its meta; a member marks a vault shared with her
/// for herself alone, sealed on her user document. Agents see the owner's mark in <c>ls /</c>.
/// </summary>
[Collection("app")]
public sealed class NotForAiVaultTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private IMongoCollection<UserDocument> Users => app.PublicApi.Services.GetRequiredService<IMongoDatabase>().GetCollection<UserDocument>("users");

    private static async Task<JsonNode> MarkAsync(RestClient user, string vault, bool notForAi)
    {
        using var response = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{Uri.EscapeDataString(vault)}/not-for-ai", new { notForAi });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    /// <summary>The vault as the session's list shows it: (owner's mark, her own mark).</summary>
    private static async Task<(bool NotForAi, bool Mine)> ListedAsync(RestClient user, string vault)
    {
        var list = await RestClient.JsonAsync(await user.GetAsync("/api/vaults"));
        var view = list.AsArray().Single(v => v!["name"]!.GetValue<string>() == vault)!;
        return (view["notForAi"]!.GetValue<bool>(), view["notForAiMine"]!.GetValue<bool>());
    }

    [Fact]
    public async Task The_owner_marks_her_vault_and_clears_it_again()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        Assert.Equal((false, false), await ListedAsync(alice, "Work"));

        var marked = await MarkAsync(alice, "Work", true);

        Assert.True(marked["notForAi"]!.GetValue<bool>());
        Assert.False(marked["notForAiMine"]!.GetValue<bool>());
        Assert.Equal((true, false), await ListedAsync(alice, "Work"));

        await MarkAsync(alice, "Work", false);
        Assert.Equal((false, false), await ListedAsync(alice, "Work"));
    }

    [Fact]
    public async Task The_owners_mark_holds_for_every_member_who_cant_clear_it()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Maintain);
        await MarkAsync(owner, "Work", true);

        Assert.Equal((true, false), await ListedAsync(member, "Team"));
        // Her own "no" leaves the owner's mark as it is.
        await MarkAsync(member, "Team", false);
        Assert.Equal((true, false), await ListedAsync(member, "Team"));
        Assert.Equal((true, false), await ListedAsync(owner, "Work"));
    }

    [Fact]
    public async Task A_member_marks_a_shared_vault_for_herself_alone()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);

        var marked = await MarkAsync(member, "Team", true);

        Assert.False(marked["notForAi"]!.GetValue<bool>());
        Assert.True(marked["notForAiMine"]!.GetValue<bool>());
        Assert.Equal((false, true), await ListedAsync(member, "Team"));
        Assert.Equal((false, false), await ListedAsync(owner, "Work"));
        Assert.Equal((false, false), await ListedAsync(member, "Own"));

        await MarkAsync(member, "Team", false);
        Assert.Equal((false, false), await ListedAsync(member, "Team"));
    }

    [Fact]
    public async Task Her_own_marks_are_sealed()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);
        var vaultId = await owner.VaultIdAsync();

        await MarkAsync(member, "Team", true);

        var stored = await Users.Find(u => u.Id == member.User.Id).Project(u => u.NotForAiVaults).FirstAsync(Ct);
        Assert.NotNull(stored);
        Assert.DoesNotContain(vaultId, Encoding.Latin1.GetString(stored), StringComparison.Ordinal);
        Assert.Equal([vaultId], NotForAiVaults.OpenList(member.User.Id, member.UserKey, stored));
    }

    [Fact]
    public async Task Her_own_marks_survive_a_reencryption()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);
        await MarkAsync(member, "Team", true);

        using (var reencrypted = await member.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        Assert.Equal((false, true), await ListedAsync(member, "Team"));
    }

    [Fact]
    public async Task A_key_doesnt_change_the_mark()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        var key = await alice.KeyAsync("agent", KeyRight.Maintain);

        using var refused = await alice.SendAsync(HttpMethod.Put, "/api/vaults/Work/not-for-ai", new { notForAi = true }, bearer: key);

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal((false, false), await ListedAsync(alice, "Work"));
    }

    [Fact]
    public async Task An_unknown_vault_is_not_found()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");

        using var response = await alice.SendAsync(HttpMethod.Put, "/api/vaults/Elsewhere/not-for-ai", new { notForAi = true });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task An_agent_sees_the_owners_mark_in_ls()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        var key = await alice.KeyAsync("agent", KeyRight.Read);
        await MarkAsync(alice, "Work", true);

        var ls = await alice.ShAsync("ls /", key);

        Assert.False(ls.IsError, ls.Text);
        Assert.Equal("Work/ (not for AI)", ls.Text);
    }

    [Fact]
    public async Task An_agent_of_a_member_sees_the_owners_mark_beside_the_share()
    {
        var owner = await RestClient.NewAsync(app.PublicApi, "Work");
        var member = await RestClient.NewAsync(app.PublicApi, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);
        await MarkAsync(owner, "Work", true);
        var key = await RestClient.Existing(app.PublicApi, member.User, member.UserKey, member.Session, "Team").KeyAsync("agent", KeyRight.Read);

        var ls = await member.ShAsync("ls /", key);

        Assert.False(ls.IsError, ls.Text);
        Assert.Matches("^Team/ \\(shared by \".+\", read; not for AI\\)$", ls.Text);
    }

    [Fact]
    public async Task A_rename_keeps_the_mark()
    {
        var alice = await RestClient.NewAsync(app.PublicApi, "Work");
        await MarkAsync(alice, "Work", true);

        using (var renamed = await alice.SendAsync(HttpMethod.Put, "/api/vaults/Work/name", new { name = "Job" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, renamed.StatusCode);
        }

        Assert.Equal((true, false), await ListedAsync(alice, "Job"));
    }
}
