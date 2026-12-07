// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Handoffs;

/// <summary>A note's hand-off for the web app (ADR 0100): read with who asked, set and withdrawn with the caller's rights.</summary>
[Collection("app")]
public sealed class HandoffApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string Url(string vault, string rest = "") => $"/api/vaults/{Uri.EscapeDataString(vault)}/handoff{rest}";

    private static async Task<JsonNode> GetOkAsync(RestClient user, string vault, string path)
    {
        using var response = await user.GetAsync($"{Url(vault)}?path={Uri.EscapeDataString(path)}");
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    private static async Task<HttpResponseMessage> PostAsync(RestClient user, string vault, string rest, object body) =>
        await user.SendAsync(HttpMethod.Post, Url(vault, rest), body);

    private static async Task<JsonNode> PostOkAsync(RestClient user, string vault, string rest, object body)
    {
        using var response = await PostAsync(user, vault, rest, body);
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{response.StatusCode}: {await response.Content.ReadAsStringAsync(Ct)}");
        return await JsonAsync(response);
    }

    private static async Task<string> ContentAsync(RestClient user, string path) => (await user.ReadAsync(path))["content"]!.GetValue<string>();

    [Fact]
    public async Task Hands_a_note_off_reads_it_back_and_withdraws_it()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("Transcript.md", "# Transcript\nso um yeah\n");

        var none = await GetOkAsync(alice, "Work", "/Work/Transcript.md");
        Assert.Null(none["task"]);
        Assert.True(none["canWrite"]!.GetValue<bool>());

        var written = await PostOkAsync(alice, "Work", "", new { path = "/Work/Transcript.md", task = "Clean up the transcript" });
        Assert.Equal("/Work/Transcript.md", written["path"]!.GetValue<string>());
        Assert.Equal("Clean up the transcript", written["note"]!["task"]!.GetValue<string>());
        Assert.True(written["note"]!["requestedBy"]!["own"]!.GetValue<bool>());
        Assert.Equal("---\nhandoff: Clean up the transcript\n---\n# Transcript\nso um yeah\n", await ContentAsync(alice, "Transcript.md"));

        var removed = await PostOkAsync(alice, "Work", "/remove", new { path = "/Work/Transcript.md" });
        Assert.Null(removed["note"]!["task"]);
        Assert.Equal("# Transcript\nso um yeah\n", await ContentAsync(alice, "Transcript.md"));
    }

    [Fact]
    public async Task An_empty_task_is_refused()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n");

        using var response = await PostAsync(alice, "Work", "", new { path = "/Work/Plan.md", task = "  " });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("# Plan\n", await ContentAsync(alice, "Plan.md"));
    }

    [Fact]
    public async Task A_members_hand_off_is_not_the_owners_own_and_a_reader_can_not_hand_off()
    {
        var alice = await NewAsync(app.PublicApi, vault: "Work");
        var bob = await NewAsync(app.PublicApi, vault: "Own");
        await alice.ShareWithAsync(bob, "Shared", MemberRole.Write);
        await alice.CreateAsync("Plan.md", "# Plan\n");

        await PostOkAsync(bob, "Shared", "", new { path = "/Shared/Plan.md", task = "Turn it into a checklist" });

        var seen = await GetOkAsync(alice, "Work", "/Work/Plan.md");
        Assert.Equal("Turn it into a checklist", seen["task"]!.GetValue<string>());
        Assert.False(seen["requestedBy"]!["own"]!.GetValue<bool>());
        Assert.True(((await GetOkAsync(bob, "Shared", "/Shared/Plan.md"))["requestedBy"]!["own"]!).GetValue<bool>());

        var carol = await NewAsync(app.PublicApi, vault: "Hers");
        await alice.ShareWithAsync(carol, "Shared", MemberRole.Read);
        Assert.False((await GetOkAsync(carol, "Shared", "/Shared/Plan.md"))["canWrite"]!.GetValue<bool>());
        using var refused = await PostAsync(carol, "Shared", "/remove", new { path = "/Shared/Plan.md" });
        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
    }
}
