// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Api;

/// <summary>A changeset reverted over REST (teamwork design §2.3): sessions only, write rights, plans bound to the account,
/// writers named per viewer.</summary>
[Collection("app")]
public sealed class RevertApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static string Base(string vault) => $"/api/vaults/{Uri.EscapeDataString(vault)}";

    private static async Task PutAsync(RestClient user, string path, string content, string? bearer = null, string? version = null)
    {
        using var response = await user.SendAsync(HttpMethod.Put, path, new { content, version }, bearer);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Ct));
    }

    private static async Task<string> VersionAsync(RestClient user, string path) => (await RestClient.JsonAsync(await user.GetAsync(path)))["version"]!.GetValue<string>();

    /// <summary>The id of the newest row of the vault's activity that has one.</summary>
    private static async Task<string> ChangesetAsync(RestClient user, string vault)
    {
        using var response = await user.GetAsync($"{Base(vault)}/activity");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response))["rows"]!.AsArray().First(r => r!["id"] is not null)!["id"]!.GetValue<string>();
    }

    private static Task<HttpResponseMessage> PreviewAsync(RestClient user, string vault, string id, string? bearer = null) =>
        user.SendAsync(HttpMethod.Post, $"{Base(vault)}/changesets/{id}/preview", new { }, bearer);

    private static Task<HttpResponseMessage> RevertAsync(RestClient user, string vault, string id, string plan) =>
        user.SendAsync(HttpMethod.Post, $"{Base(vault)}/changesets/{id}/revert", new { plan });

    /// <summary>The user's agent changes plan.md, adds new.md and removes old.md in one changeset.</summary>
    private static async Task<string> AgentSessionAsync(RestClient user)
    {
        await PutAsync(user, user.Url("plan.md"), "Zebras\n");
        await PutAsync(user, user.Url("old.md"), "Old\n");
        var agent = await user.KeyAsync("agent" + Guid.NewGuid().ToString("N")[..6], KeyRight.Write);
        await PutAsync(user, user.Url("plan.md"), "Lions\n", agent, await VersionAsync(user, user.Url("plan.md")));
        await PutAsync(user, user.Url("new.md"), "New\n", agent);
        using var removed = await user.SendAsync(HttpMethod.Delete, user.Url("old.md"), bearer: agent);
        Assert.True(removed.IsSuccessStatusCode);
        return await ChangesetAsync(user, user.Vault);
    }

    [Fact]
    public async Task A_preview_and_its_plan_revert_the_changeset_in_one_restore_row()
    {
        var user = await RestClient.NewAsync(Api);
        var id = await AgentSessionAsync(user);

        using var preview = await PreviewAsync(user, user.Vault, id);
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var body = await RestClient.JsonAsync(preview);
        Assert.Equal(
            ["back /Arbeit/plan.md", "restore /Arbeit/old.md", "trash /Arbeit/new.md"],
            body["changes"]!.AsArray().Select(c => $"{c!["kind"]} {c["path"]}").Order(StringComparer.Ordinal));
        Assert.Empty(body["skipped"]!.AsArray());

        using var reverted = await RevertAsync(user, user.Vault, id, body["plan"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.OK, reverted.StatusCode);
        Assert.Equal(3, (await RestClient.JsonAsync(reverted))["reverted"]!.GetValue<int>());

        Assert.Equal("Zebras\n", (await user.ReadAsync("plan.md"))["content"]!.GetValue<string>());
        Assert.Equal("Old\n", (await user.ReadAsync("old.md"))["content"]!.GetValue<string>());
        using var gone = await user.GetAsync(user.Url("new.md"));
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
        using var activity = await user.GetAsync($"{Base(user.Vault)}/activity");
        var row = (await RestClient.JsonAsync(activity))["rows"]![0]!;
        Assert.Null(row["id"]);
        Assert.True(row["restore"]!.GetValue<bool>());
        Assert.Equal(3, row["files"]!.AsArray().Count);
    }

    [Fact]
    public async Task An_apply_after_a_change_since_the_preview_is_a_409_naming_the_file()
    {
        var user = await RestClient.NewAsync(Api);
        var id = await AgentSessionAsync(user);
        using var preview = await PreviewAsync(user, user.Vault, id);
        var plan = (await RestClient.JsonAsync(preview))["plan"]!.GetValue<string>();
        await PutAsync(user, user.Url("plan.md"), "Mine\n", version: await VersionAsync(user, user.Url("plan.md")));

        using var stale = await RevertAsync(user, user.Vault, id, plan);

        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(["/Arbeit/plan.md"], (await RestClient.JsonAsync(stale))["changed"]!.AsArray().Select(c => c!.GetValue<string>()));
        using var still = await user.GetAsync(user.Url("new.md"));
        Assert.Equal(HttpStatusCode.OK, still.StatusCode);

        using var again = await PreviewAsync(user, user.Vault, id);
        var skipped = Assert.Single((await RestClient.JsonAsync(again))["skipped"]!.AsArray())!;
        Assert.Equal(("/Arbeit/plan.md", "changed", user.Username), (skipped["path"]!.GetValue<string>(), skipped["reason"]!.GetValue<string>(), skipped["by"]!.GetValue<string>()));
    }

    [Fact]
    public async Task A_key_gets_no_revert_and_an_unknown_id_is_404()
    {
        var user = await RestClient.NewAsync(Api);
        var id = await AgentSessionAsync(user);
        var key = await user.KeyAsync("other" + Guid.NewGuid().ToString("N")[..6], KeyRight.Write);

        using var byKey = await PreviewAsync(user, user.Vault, id, key);
        using var unknown = await PreviewAsync(user, user.Vault, "0123456789abcdef");
        using var odd = await PreviewAsync(user, user.Vault, "..%2F");

        Assert.Equal(HttpStatusCode.Forbidden, byKey.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, odd.StatusCode);
    }

    [Fact]
    public async Task Another_vaults_changeset_is_404_and_another_accounts_plan_is_unknown()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Gartenarbeit");
        var bob = await RestClient.NewAsync(Api, vault: "Work");
        await alice.ShareWithAsync(bob, "garten");
        var id = await AgentSessionAsync(alice);
        using var preview = await PreviewAsync(alice, alice.Vault, id);
        var plan = (await RestClient.JsonAsync(preview))["plan"]!.GetValue<string>();

        // Bob's own vault has no such changeset, whoever's id it is.
        using var elsewhere = await PreviewAsync(bob, "Work", id);
        Assert.Equal(HttpStatusCode.NotFound, elsewhere.StatusCode);

        // Alice's plan is hers: Bob, who may write the vault, can't apply it.
        using var applied = await RevertAsync(bob, "garten", id, plan);
        Assert.Equal(HttpStatusCode.Conflict, applied.StatusCode);
        Assert.Contains("Unknown or expired plan", await RestClient.ErrorAsync(applied), StringComparison.Ordinal);
        using var still = await alice.GetAsync(alice.Url("new.md"));
        Assert.Equal(HttpStatusCode.OK, still.StatusCode);
    }

    [Fact]
    public async Task A_member_sees_another_member_as_another_user_and_a_reader_is_refused()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Gartenarbeit");
        var bob = await RestClient.NewAsync(Api, vault: "Work");
        var carol = await RestClient.NewAsync(Api, vault: "Notes");
        var dave = await RestClient.NewAsync(Api, vault: "Mine");
        await alice.ShareWithAsync(bob, "garten");
        await alice.ShareWithAsync(carol, "garten");
        await alice.ShareWithAsync(dave, "garten", MemberRole.Read);
        var id = await AgentSessionAsync(alice);
        await PutAsync(carol, "/api/notes/garten/plan.md", "Carol's\n", version: await VersionAsync(carol, "/api/notes/garten/plan.md"));

        using var preview = await PreviewAsync(bob, "garten", id);
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var skipped = Assert.Single((await RestClient.JsonAsync(preview))["skipped"]!.AsArray())!;
        Assert.Equal(("/garten/plan.md", WriterLabels.AnotherUser), (skipped["path"]!.GetValue<string>(), skipped["by"]!.GetValue<string>()));
        Assert.DoesNotContain(carol.Username, await preview.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);

        using var byReader = await PreviewAsync(dave, "garten", id);
        Assert.Equal(HttpStatusCode.Forbidden, byReader.StatusCode);
    }

    [Fact]
    public async Task The_openapi_document_lists_the_revert_endpoints()
    {
        var user = await RestClient.NewAsync(Api);
        using var response = await user.GetAsync("/api/openapi.json");

        var paths = (await RestClient.JsonAsync(response))["paths"]!.AsObject();
        Assert.NotNull(paths["/api/vaults/{vault}/changesets/{id}/preview"]?["post"]);
        var revert = paths["/api/vaults/{vault}/changesets/{id}/revert"]?["post"];
        Assert.NotNull(revert?["responses"]?["409"]);
    }
}
