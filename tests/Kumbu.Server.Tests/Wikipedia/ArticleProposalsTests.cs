// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Proposals;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using static Kumbu.Server.Tests.Wikipedia.FakeWikipediaWorld;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>
/// An agent's add or update of an external note in a shared vault waits as a proposal (ADR 0171, external notes design
/// §7): the server fetches at once and keeps the article in the agent's open proposal; approved by its person, who needs
/// write herself, the source writes it. With trust in the vault's people, or in her own unshared vault, it writes directly.
/// </summary>
[Collection("app")]
public sealed class ArticleProposalsTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Proposed = "proposed: waits for the person's approval (untrusted ls)";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program>? _api;

    private FakeWikipediaWorld World { get; } = Schiller();

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureTestServices(services =>
        services.AddHttpClient(Kumbu.Server.Wikipedia.WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => World)));

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
    }

    private static FakeWikipediaWorld Schiller()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Html("Schiller war ein Dichter in [[Weimar]]."), "deutscher Dichter");
        world.Add("en", "Friedrich Schiller", "Q22670", Html("Schiller was a poet in [[Weimar]]."), "German poet");
        return world;
    }

    /// <summary>A user with her vault <paramref name="vault"/> and her languages, German and English.</summary>
    private async Task<RestClient> UserAsync(string vault)
    {
        var user = (await RestClient.NewAsync(app.PublicApi, vault)).On(Api);
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "de", "en" } });
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        return user;
    }

    /// <summary>An agent key of <paramref name="user"/> that may write <paramref name="vaultId"/>; no trust given.</summary>
    private async Task<string> AgentKeyAsync(RestClient user, string vaultId) =>
        (await Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct)).Key;

    /// <summary>Alice's vault Team, shared with Bob as a writer (alias Team too).</summary>
    private async Task<(RestClient Alice, RestClient Bob, string VaultId, string Membership)> SharedAsync()
    {
        var alice = await UserAsync("Team");
        var bob = await UserAsync("Bobs");
        var membership = await alice.ShareWithAsync(bob, "Team");
        return (alice, bob, await alice.VaultIdAsync(), membership);
    }

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task<JsonNode> OnlyProposalAsync(RestClient user)
    {
        using var listed = await user.GetAsync("/api/proposals");
        var id = Assert.Single((await OkAsync(listed))["proposals"]!.AsArray())!["id"]!.GetValue<string>();
        using var read = await user.GetAsync($"/api/proposals/{id}");
        return await OkAsync(read);
    }

    private static async Task<HttpResponseMessage> ApproveAsync(RestClient user, JsonNode proposal) =>
        await user.SendAsync(HttpMethod.Post, $"/api/proposals/{proposal["id"]!.GetValue<string>()}/approve", new
        {
            revision = proposal["revision"]!.GetValue<long>(),
            seen = proposal["notes"]!.AsArray().Select(n => new { path = n!["path"]!.GetValue<string>(), version = n["version"]?.GetValue<string>() }).ToArray(),
        });

    private static async Task<HttpStatusCode> NoteStatusAsync(RestClient user, string path)
    {
        using var response = await user.GetAsync(user.Url(path));
        return response.StatusCode;
    }

    private RequestCaller Session(RestClient user) =>
        RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, Api.Services.GetRequiredService<VaultCatalog>());

    /// <summary>The note as the store keeps it, read as <paramref name="user"/>.</summary>
    private async Task<StoredNote?> StoredAsync(RestClient user, string path)
    {
        var caller = Session(user);
        var store = new EncryptedNoteStore(Api.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        Assert.True(VaultPath.TryParse(path, out var at));
        return await store.GetAsync(at, Ct);
    }

    /// <summary>The sealed notes of <paramref name="user"/>'s one open proposal.</summary>
    private async Task<IReadOnlyList<SealedProposalNote>> SealedAsync(RestClient user)
    {
        var proposals = Api.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>();
        var doc = Assert.Single(await proposals.OpenOfUserAsync(user.User.Id, Ct));
        var access = (await Session(user).OpenVaultsAsync(Ct)).Single(a => a.Id == doc.Vault);
        return Kumbu.Server.Proposals.Proposals.Open(access.Vault, doc).Notes;
    }

    [Fact]
    public async Task Agent_add_in_shared_vault_becomes_proposal()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);

        var (isError, text) = await alice.ShAsync("external add Q22670 --to /Team", key);

        Assert.False(isError, text);
        Assert.Equal($"Q22670: {Proposed}", text);
        Assert.Equal(HttpStatusCode.NotFound, await NoteStatusAsync(alice, "Friedrich Schiller.md"));

        var sealedNote = Assert.Single(await SealedAsync(alice));
        Assert.Equal("/Team/Friedrich Schiller.md", sealedNote.Path);
        Assert.Null(sealedNote.BaseVersion);
        Assert.Equal(NoteSources.Wikipedia, sealedNote.Source?.Type);
        Assert.Equal("Q22670", sealedNote.Source!.Item);
        Assert.Equal(["de", "en"], sealedNote.Source.Languages.Keys);
        Assert.Contains("Schiller war ein Dichter", sealedNote.Content, StringComparison.Ordinal);

        // The person reviews it as an article: its title, languages and folder, and the text as a preview.
        var note = Assert.Single((await OnlyProposalAsync(alice))["notes"]!.AsArray())!;
        Assert.True(note["new"]!.GetValue<bool>());
        var source = note["source"]!;
        Assert.Equal("wikipedia", source["type"]!.GetValue<string>());
        Assert.Equal("Friedrich Schiller", source["title"]!.GetValue<string>());
        Assert.Equal(["de", "en"], source["languages"]!.AsArray().Select(l => l!.GetValue<string>()));
        Assert.Equal("/Team", source["folder"]!.GetValue<string>());
        Assert.Contains("Schiller war ein Dichter", note["after"]!.GetValue<string>(), StringComparison.Ordinal);
        // Its links are Wikipedia's, not the agent's: none is named as a link out the agent wrote.
        Assert.Contains("https://de.wikipedia.org/", note["after"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Empty(note["links"]!.AsArray());

        // The same item again is named, not proposed twice.
        var (againError, again) = await alice.ShAsync("external add \"Friedrich Schiller\" --to /Team", key);
        Assert.True(againError, again);
        Assert.Equal("Friedrich Schiller: Already proposed as /Team/Friedrich Schiller.md.", again);
        Assert.Single(await SealedAsync(alice));
    }

    [Fact]
    public async Task A_proposal_says_when_its_facts_are_missing()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        World.Down = uri => uri.Query.Contains("claims", StringComparison.Ordinal);

        var (_, text) = await alice.ShAsync("external add Q22670 --to /Team", await AgentKeyAsync(alice, vaultId));

        Assert.Equal($"Q22670: {Proposed}; Wikidata couldn't be asked for its facts now, update it later to get them", text);
    }

    [Fact]
    public async Task A_waiting_article_keeps_its_source_and_the_agent_cant_write_its_text()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        await alice.ShAsync("external add Q22670 --to /Team", key);

        var onto = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Team/Friedrich Schiller.md", ["content"] = "mine\n" }, key);
        var beside = await alice.ToolAsync("write", new Dictionary<string, object?> { ["path"] = "/Team/Plan.md", ["content"] = "plan\n" }, key);

        Assert.True(onto.IsError);
        Assert.False(beside.IsError);
        var notes = await SealedAsync(alice);
        Assert.Equal(["/Team/Friedrich Schiller.md", "/Team/Plan.md"], notes.Select(n => n.Path));
        Assert.Equal("Q22670", notes[0].Source?.Item);
        Assert.Contains("Schiller war ein Dichter", notes[0].Content, StringComparison.Ordinal);
        Assert.Null(notes[1].Source);
    }

    [Fact]
    public async Task Approve_writes_as_source()
    {
        World.Items["Q22670"] = (5, Naming("P106", "Q49757"));
        World.Labels["Q49757"] = ("en", "poet");
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        await alice.ShAsync("external add Q22670 --to /Team", key);
        var proposed = Assert.Single(await SealedAsync(alice));

        using (var approved = await ApproveAsync(alice, await OnlyProposalAsync(alice))) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);

        var stored = await StoredAsync(alice, "/Team/Friedrich Schiller.md");
        Assert.NotNull(stored);
        Assert.Equal("Wikipedia", stored.LastWriter);
        Assert.Equal(WriterRef.ForSource(NoteSources.Wikipedia), stored.Ref);
        Assert.Equal("Added by Claude", stored.Message);
        Assert.Equal(JsonSerializer.Serialize(proposed.Source), JsonSerializer.Serialize(stored.Source));
        Assert.Contains("\noccupation:\n  - poet\n", proposed.Content, StringComparison.Ordinal);
        Assert.Contains("\noccupation:\n  - poet\n", stored.Content, StringComparison.Ordinal);
        using var listed = await alice.GetAsync("/api/proposals");
        Assert.Empty((await OkAsync(listed))["proposals"]!.AsArray());
    }

    [Fact]
    public async Task Reader_cannot_approve()
    {
        var (alice, bob, vaultId, membership) = await SharedAsync();
        var key = await AgentKeyAsync(bob, vaultId);
        var (isError, text) = await bob.ShAsync("external add Q22670 --to /Team", key);
        Assert.False(isError, text);
        var proposal = await OnlyProposalAsync(bob);

        // Bob may only read now: his approval would write.
        await Share.SetRoleAsync(app.Database, membership, MemberRole.Read);
        using var approved = await ApproveAsync(bob, proposal);

        Assert.Equal(HttpStatusCode.Forbidden, approved.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, await NoteStatusAsync(alice, "Friedrich Schiller.md"));
    }

    [Fact]
    public async Task Trusted_vault_writes_directly()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        await Share.TrustAgentsAsync(Api.Services, alice.User.Id, vaultId);

        var (isError, text) = await alice.ShAsync("external add Q22670 --to /Team", key);

        Assert.False(isError, text);
        Assert.Equal("Q22670: added as /Team/Friedrich Schiller.md", text);
        Assert.Equal(HttpStatusCode.OK, await NoteStatusAsync(alice, "Friedrich Schiller.md"));
        Assert.Empty(await Api.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>().OpenOfUserAsync(alice.User.Id, Ct));
    }

    [Fact]
    public async Task Agent_update_becomes_proposal_with_base_version()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        using (var added = await alice.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Team" }))
        {
            Assert.Null((await OkAsync(added)).AsArray().Single()!["refusal"]);
        }

        var before = (await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!;
        World["de", "Friedrich Schiller"].Revision = 2000;
        World["de", "Friedrich Schiller"].Html = Html("Schiller war ein Dichter und Arzt.");

        var (isError, text) = await alice.ShAsync("external update \"/Team/Friedrich Schiller.md\"", key);

        Assert.False(isError, text);
        Assert.Equal($"/Team/Friedrich Schiller.md: {Proposed}", text);
        Assert.Equal(before.Version, (await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!.Version);
        var sealedNote = Assert.Single(await SealedAsync(alice));
        Assert.Equal(before.Version, sealedNote.BaseVersion);
        Assert.Equal(2000, sealedNote.Source!.Languages["de"].Revision);
        Assert.Contains("und Arzt", sealedNote.Content, StringComparison.Ordinal);
        var proposal = await OnlyProposalAsync(alice);
        var note = Assert.Single(proposal["notes"]!.AsArray())!;
        Assert.False(note["new"]!.GetValue<bool>());
        Assert.Null(note["blocked"]);

        // She updates it herself meanwhile: the agent's update was built on the state before, and can't apply.
        World["de", "Friedrich Schiller"].Revision = 3000;
        World["de", "Friedrich Schiller"].Html = Html("Schiller war ein Dichter, Arzt und Historiker.");
        using (var updated = await alice.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Team/Friedrich Schiller.md" }))
        {
            Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        }

        var now = (await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!;
        Assert.NotEqual(before.Version, now.Version);
        using var approved = await ApproveAsync(alice, await OnlyProposalAsync(alice));

        Assert.Equal(HttpStatusCode.Conflict, approved.StatusCode);
        Assert.Equal(now.Version, (await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!.Version);
        Assert.Equal("updated", Assert.Single((await OnlyProposalAsync(alice))["notes"]!.AsArray())!["blocked"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("updated")]
    [InlineData("added")]
    [InlineData("renamed")]
    public async Task An_agents_update_never_takes_back_what_another_language_got_since(string since)
    {
        var (alice, bob, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        using (var added = await alice.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Team" }))
        {
            Assert.Null((await OkAsync(added)).AsArray().Single()!["refusal"]);
        }

        World["en", "Friedrich Schiller"].Revision = 2000;
        World["en", "Friedrich Schiller"].Html = Html("Schiller was a poet and playwright.");
        await alice.ShAsync("external update \"/Team/Friedrich Schiller.md\"", key);
        Assert.Null(Assert.Single((await OnlyProposalAsync(alice))["notes"]!.AsArray())!["blocked"]);

        // She updates it herself meanwhile; the German text, and so the note's version, stays as the agent had it.
        switch (since)
        {
            case "updated":
                World["en", "Friedrich Schiller"].Revision = 3000;
                World["en", "Friedrich Schiller"].Html = Html("Schiller was a poet, playwright and historian.");
                break;
            case "added":
                World.Add("fr", "Friedrich Schiller", "Q22670", Html("Schiller était un poète."), "poète allemand");
                using (var saved = await bob.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "fr", "de" } })) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
                break;
            case "renamed":
                World.Remove("en", "Friedrich Schiller");
                World.Add("en", "Schiller (poet)", "Q22670", Html("Schiller was a poet, playwright and historian."), "German poet");
                break;
        }

        using (var updated = await alice.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = "/Team/Friedrich Schiller.md" }))
        {
            Assert.Equal(HttpStatusCode.OK, updated.StatusCode);
        }

        var now = (await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!;
        Assert.Equal(Assert.Single(await SealedAsync(alice)).BaseVersion, now.Version);
        Assert.Equal(since == "added", now.Source!.Languages.ContainsKey("fr"));
        Assert.Equal(since == "renamed" ? "Schiller (poet)" : "Friedrich Schiller", now.Source.Languages["en"].Title);
        var proposal = await OnlyProposalAsync(alice);
        Assert.Equal("updated", Assert.Single(proposal["notes"]!.AsArray())!["blocked"]!.GetValue<string>());
        using var approved = await ApproveAsync(alice, proposal);

        Assert.Equal(HttpStatusCode.Conflict, approved.StatusCode);
        Assert.Equal(JsonSerializer.Serialize(now.Source), JsonSerializer.Serialize((await StoredAsync(alice, "/Team/Friedrich Schiller.md"))!.Source));
    }

    [Fact]
    public async Task An_approval_after_the_vault_got_the_item_can_only_be_rejected()
    {
        var (alice, _, vaultId, _) = await SharedAsync();
        var key = await AgentKeyAsync(alice, vaultId);
        await alice.ShAsync("external add Q22670 --to /Team", key);
        using (var added = await alice.SendAsync(HttpMethod.Post, "/api/wikipedia/articles", new { inputs = new[] { "Q22670" }, folder = "/Team/People" }))
        {
            Assert.Null((await OkAsync(added)).AsArray().Single()!["refusal"]);
        }

        var proposal = await OnlyProposalAsync(alice);
        Assert.Equal("already", Assert.Single(proposal["notes"]!.AsArray())!["blocked"]!.GetValue<string>());
        using var approved = await ApproveAsync(alice, proposal);

        Assert.Equal(HttpStatusCode.Conflict, approved.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, await NoteStatusAsync(alice, "Friedrich Schiller.md"));
    }

    [Fact]
    public async Task Own_vault_agent_writes_directly()
    {
        var alice = await UserAsync("Mine");
        var key = await AgentKeyAsync(alice, await alice.VaultIdAsync());

        var (isError, text) = await alice.ShAsync("external add Q22670 --to /Mine", key);

        Assert.False(isError, text);
        Assert.Equal("Q22670: added as /Mine/Friedrich Schiller.md", text);
        Assert.Equal(HttpStatusCode.OK, await NoteStatusAsync(alice, "Friedrich Schiller.md"));
    }
}
