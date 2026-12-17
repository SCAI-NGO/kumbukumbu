// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Core.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Proposals;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>
/// An agent's add, join or update of a Zotero item in a shared vault waits as a proposal (Zotero items design §8, ADR
/// 0171): fetched at once with its person's key, sealed without the private parts and without the PDF's bytes; approved
/// by its person, the source writes it, the PDF fetched then with her key. With trust in the vault's people it writes
/// directly.
/// </summary>
[Collection("app")]
public sealed class ZoteroProposalsTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Proposed = "proposed: waits for the person's approval (untrusted ls)";

    private const string AliceKey = "AliceKeyAliceKeyAlice001";

    private const string Doi = "10.48550/arXiv.1706.03762";

    private const string Title = "Attention Is All You Need";

    private const string Note = "/Team/" + Title + ".md";

    private const string Private = "a thought of my own";

    private static readonly byte[] AlicesPdf = PdfJobTests.Pdf("Alice's copy");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program>? _api, _off;

    private FakeZoteroWorld World { get; } = new();

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureTestServices(services => services.AddSingleton<IZotero>(World)));

    /// <summary>The same server with Zotero switched off (<c>KUMBU_ZOTERO</c>).</summary>
    private WebApplicationFactory<Program> Off => _off ??= app.PublicApi.WithWebHostBuilder(b =>
    {
        b.UseSetting("Kumbu:Zotero:Enabled", "false");
        b.ConfigureTestServices(services => services.AddSingleton<IZotero>(World));
    });

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
        if (_off is not null) await _off.DisposeAsync();
    }

    /// <summary>Alice's vault Team, shared with Bob as a writer; Alice connected to her library (the paper, its PDF, one
    /// annotation and one tagged private), and an agent key of hers for Team, no trust given.</summary>
    private async Task<(RestClient Alice, string Key, string VaultId)> SharedAsync()
    {
        var library = World.Account(AliceKey, 101, "alice");
        library.Add("ALICITM1", Title, doi: Doi, date: "2017");
        library.AddPdf("ALICITM1", "ALICPDF1", AlicesPdf);
        library.AddAnnotation("ALICITM1", "ALICPDF1", "ALICANN1", "Scaled dot-product attention");
        library.AddAnnotation("ALICITM1", "ALICPDF1", "ALICANN2", Private, null, "5", "private");
        var alice = await RestClient.NewAsync(Api, "Team");
        var bob = await RestClient.NewAsync(Api, "Bobs");
        await alice.ShareWithAsync(bob, "Team");
        using (var put = await alice.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = AliceKey })) Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        using var created = await alice.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Claude", vaults = new Dictionary<string, string> { ["Team"] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        return (alice, (await RestClient.JsonAsync(created))["key"]!.GetValue<string>(), await alice.VaultIdAsync());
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

    private EncryptedNoteStore Store(RestClient user) =>
        new(Api.Services.GetRequiredService<VaultCatalog>(),
            RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, Api.Services.GetRequiredService<VaultCatalog>()).Credential);

    private async Task<StoredNote?> StoredAsync(RestClient user, string path) => await Store(user).GetAsync(P(path), Ct);

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var at) ? at : throw new ArgumentException(path);

    private async Task<IReadOnlyList<SealedProposalNote>> SealedAsync(RestClient user)
    {
        var proposals = Api.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>();
        var doc = Assert.Single(await proposals.OpenOfUserAsync(user.User.Id, Ct));
        var access = (await RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, Api.Services.GetRequiredService<VaultCatalog>()).OpenVaultsAsync(Ct))
            .Single(a => a.Id == doc.Vault);
        return Kumbu.Server.Proposals.Proposals.Open(access.Vault, doc).Notes;
    }

    [Fact]
    public async Task Agent_add_in_shared_vault_is_proposal()
    {
        var (alice, key, _) = await SharedAsync();

        var (isError, text) = await alice.ShAsync($"external add {Doi} --to /Team", key);

        Assert.False(isError, text);
        Assert.Equal($"{Doi}: {Proposed}", text);
        Assert.Null(await StoredAsync(alice, Note));
        Assert.Null(await Store(alice).GetAttachmentAsync(ZoteroPaths.PdfFor(P(Note)), Ct));

        var sealedNote = Assert.Single(await SealedAsync(alice));
        Assert.Equal(Note, sealedNote.Path);
        Assert.Null(sealedNote.BaseVersion);
        Assert.Equal((NoteSources.Zotero, "zotero:doi:" + Doi.ToLowerInvariant()), (sealedNote.Source!.Type, sealedNote.Source.Item));
        // A shared vault: the private annotation is neither in the text nor in the sealed source, only its key.
        Assert.Contains("Scaled dot-product attention", sealedNote.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(Private, sealedNote.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(Private, JsonSerializer.Serialize(sealedNote.Source), StringComparison.Ordinal);
        Assert.Equal(["ALICANN2"], Assert.Single(sealedNote.Source.Zotero!.Blocks).PrivateKeys);

        var note = Assert.Single((await OnlyProposalAsync(alice))["notes"]!.AsArray())!;
        var source = note["source"]!;
        Assert.Equal(("zotero", Title, "/Team"), (source["type"]!.GetValue<string>(), source["title"]!.GetValue<string>(), source["folder"]!.GetValue<string>()));
        Assert.Empty(source["languages"]!.AsArray());
        Assert.Null(note["blocked"]);

        // The same item again is named, not proposed twice.
        var again = await alice.ShAsync("external add users/101/ALICITM1 --to /Team", key);
        Assert.Equal((true, $"users/101/ALICITM1: Already proposed as {Note}."), again);
        Assert.Single(await SealedAsync(alice));
    }

    [Fact]
    public async Task Approve_writes_as_source_with_pdf()
    {
        var (alice, key, _) = await SharedAsync();
        await alice.ShAsync($"external add {Doi} --to /Team", key);
        var proposed = Assert.Single(await SealedAsync(alice));
        World.Calls.Clear();

        using (var approved = await ApproveAsync(alice, await OnlyProposalAsync(alice))) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);

        var stored = (await StoredAsync(alice, Note))!;
        Assert.Equal(("Zotero", WriterRef.ForSource(NoteSources.Zotero)), (stored.LastWriter, stored.Ref));
        Assert.Equal(proposed.Source!.Item, stored.Source!.Item);
        Assert.Equal(proposed.Content, stored.Content);
        Assert.DoesNotContain(Private, stored.Content, StringComparison.Ordinal);
        var pdf = (await Store(alice).GetAttachmentAsync(ZoteroPaths.PdfFor(P(Note)), Ct))!;
        Assert.Equal((P(Note), WriterRef.ForSource(NoteSources.Zotero)), (pdf.SourceOf, pdf.Ref));
        Assert.Equal(AlicesPdf, await StoreAttachments.ReadBytesAsync(Store(alice), pdf.Path, pdf.Current, Ct));
        // The PDF was fetched at the approval, with her key.
        Assert.NotEmpty(World.Calls);
        Assert.All(World.Calls, c => Assert.Equal(AliceKey, c.ApiKey));
        using var listed = await alice.GetAsync("/api/proposals");
        Assert.Empty((await OkAsync(listed))["proposals"]!.AsArray());
    }

    [Fact]
    public async Task Approve_without_connection_says_why()
    {
        var (alice, key, _) = await SharedAsync();
        await alice.ShAsync($"external add {Doi} --to /Team", key);
        using (var removed = await alice.SendAsync(HttpMethod.Delete, "/api/account/zotero")) Assert.True(removed.IsSuccessStatusCode);

        using var approved = await ApproveAsync(alice, await OnlyProposalAsync(alice));

        var error = await RestClient.JsonAsync(approved);
        Assert.Equal(HttpStatusCode.Conflict, approved.StatusCode);
        Assert.Equal(("not-connected", "Connect your Zotero library first: Settings › Data sources › Zotero."), (error["code"]!.GetValue<string>(), error["error"]!.GetValue<string>()));
        Assert.Null(await StoredAsync(alice, Note));
        // It waits again, for when she has connected.
        Assert.Single(await SealedAsync(alice));
    }

    [Fact]
    public async Task Approve_with_zotero_off_says_why()
    {
        var (alice, key, _) = await SharedAsync();
        await alice.ShAsync($"external add {Doi} --to /Team", key);
        var proposal = await OnlyProposalAsync(alice);

        using var approved = await ApproveAsync(alice.On(Off), proposal);

        var error = await RestClient.JsonAsync(approved);
        Assert.Equal(HttpStatusCode.Conflict, approved.StatusCode);
        Assert.Equal(
            ("switched-off", "Zotero is switched off on this server; its items stay readable but can't be added or updated."),
            (error["code"]!.GetValue<string>(), error["error"]!.GetValue<string>()));
        Assert.Null(await StoredAsync(alice, Note));
        Assert.Single(await SealedAsync(alice));
    }

    [Fact]
    public async Task Agent_join_and_unjoin_in_shared_vault_are_proposals()
    {
        var (alice, _, _) = await SharedAsync();
        using (var added = await alice.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { Doi }, folder = "/Team" })) Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        const string bobsKey = "BobKeyBobKeyBobKeyBob002", bobsPrivate = "Bob's own doubt";
        var library = World.Account(bobsKey, 202, "bob");
        library.Add("BOBITEM1", Title, doi: Doi, date: "2017");
        library.AddAnnotation("BOBITEM1", "BOBPDF01", "BOBANN01", "Multi-head attention");
        library.AddAnnotation("BOBITEM1", "BOBPDF01", "BOBANN02", bobsPrivate, null, "2", "Private");
        var bob = await RestClient.NewAsync(Api, "Bobs2");
        await alice.ShareWithAsync(bob, "Team");
        using (var put = await bob.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = bobsKey })) Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        using var created = await bob.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Claude", vaults = new Dictionary<string, string> { ["Team"] = "write" } });
        var key = (await RestClient.JsonAsync(created))["key"]!.GetValue<string>();

        var joined = await bob.ShAsync($"external add {Doi} --to /Team", key);

        Assert.Equal((false, $"{Doi}: {Proposed}"), joined);
        var join = Assert.Single(await SealedAsync(bob));
        Assert.Equal(2, join.Source!.Zotero!.Blocks.Count);
        Assert.DoesNotContain(bobsPrivate, join.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(bobsPrivate, JsonSerializer.Serialize(join.Source), StringComparison.Ordinal);
        Assert.DoesNotContain(Private, JsonSerializer.Serialize(join.Source), StringComparison.Ordinal);
        using (var approved = await ApproveAsync(bob, await OnlyProposalAsync(bob))) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);
        Assert.Equal(2, (await StoredAsync(alice, Note))!.Source!.Zotero!.Blocks.Count);

        var unjoined = await bob.ShAsync($"external unjoin \"{Note}\"", key);

        Assert.Equal((false, $"{Note}: {Proposed}"), unjoined);
        Assert.Equal(2, (await StoredAsync(alice, Note))!.Source!.Zotero!.Blocks.Count);
        using (var approved = await ApproveAsync(bob, await OnlyProposalAsync(bob))) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);
        var kept = Assert.Single((await StoredAsync(alice, Note))!.Source!.Zotero!.Blocks);
        Assert.Equal("ALICITM1", kept.Key);
        Assert.Contains("Multi-head attention", join.Content, StringComparison.Ordinal);
        Assert.DoesNotContain("Multi-head attention", (await StoredAsync(alice, Note))!.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Agent_update_in_shared_vault_is_proposal_onto_its_version()
    {
        var (alice, key, _) = await SharedAsync();
        using (var added = await alice.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { Doi }, folder = "/Team" })) Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        var before = (await StoredAsync(alice, Note))!;
        World.Library(AliceKey, "users/101").AddAnnotation("ALICITM1", "ALICPDF1", "ALICANN3", "Positional encoding");

        var (isError, text) = await alice.ShAsync($"external update \"{Note}\"", key);

        Assert.False(isError, text);
        Assert.Equal($"{Note}: {Proposed}", text);
        Assert.Equal(before.Version, (await StoredAsync(alice, Note))!.Version);
        var sealedNote = Assert.Single(await SealedAsync(alice));
        Assert.Equal(before.Version, sealedNote.BaseVersion);
        Assert.Contains("Positional encoding", sealedNote.Content, StringComparison.Ordinal);

        using (var approved = await ApproveAsync(alice, await OnlyProposalAsync(alice))) Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);
        var after = (await StoredAsync(alice, Note))!;
        Assert.Contains("Positional encoding", after.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(Private, after.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Trusted_vault_writes_directly()
    {
        var (alice, key, vaultId) = await SharedAsync();
        await Share.TrustAgentsAsync(Api.Services, alice.User.Id, vaultId);

        var (isError, text) = await alice.ShAsync($"external add {Doi} --to /Team", key);

        Assert.False(isError, text);
        Assert.Equal($"{Doi}: added as {Note}: PDF stored, your annotations 1 (1 private left out)", text);
        Assert.DoesNotContain(Private, (await StoredAsync(alice, Note))!.Content, StringComparison.Ordinal);
        Assert.Empty(await Api.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>().OpenOfUserAsync(alice.User.Id, Ct));
    }
}
