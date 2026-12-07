// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Publishing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Publishing;

/// <summary>Copies that follow their notes (ADR 0101): updated by the server once their notes were left alone, only
/// when the owner turned it on, folded into one log entry, and never with notes the copy doesn't hold yet.</summary>
[Collection("app")]
public sealed class PublicationFollowerTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private Publications Publications => Api.Services.GetRequiredService<Publications>();

    private PublicationFollower Follower => Api.Services.GetRequiredService<PublicationFollower>();

    private PublicationStore Store => Api.Services.GetRequiredService<PublicationStore>();

    private static readonly WriterRef BySession = WriterRef.ForOwner(WriterRef.Session, null);

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private async Task<(EncryptedNoteStore Notes, VaultAccess Access)> OpenAsync(RestClient alice)
    {
        var notes = new EncryptedNoteStore(Api.Services.GetRequiredService<VaultCatalog>(), new UserCredential(alice.User.Id, alice.UserKey));
        return (notes, (await notes.UnlockedVaultsAsync(Ct)).Single(a => a.Name == "Work"));
    }

    private async Task<string> PublishAsync(RestClient alice, string note, bool auto, int depth = 0)
    {
        var (notes, access) = await OpenAsync(alice);
        var published = await Publications.PublishAsync(access, notes, P(note), alice.User.Id, alice.Username, BySession, KumbuAppFactory.PublicUrl, Ct, depth, auto: auto);
        return ShareCode.Parse(published.Link[(published.Link.IndexOf('#') + 1)..])!;
    }

    private static async Task EditAsync(RestClient alice, string note, string content)
    {
        var version = (await alice.ReadAsync(note))["version"]!.GetValue<string>();
        using var put = await alice.SendAsync(HttpMethod.Put, alice.Url(note), new { content, version });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
    }

    private async Task<string> CopyAsync(string code) => (await Store.OpenCopyAsync(code, Ct))!.Value.Copy.Markdown;

    private async Task<Kumbu.Server.Publishing.PublicationState> StateAsync(RestClient alice, string note)
    {
        var (notes, access) = await OpenAsync(alice);
        return (await Publications.StateAsync(access, notes, P(note), null, Ct))!;
    }

    [Fact]
    public async Task A_following_copy_takes_what_was_written_and_logs_it_once()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n\nfirst\n");
        var code = await PublishAsync(alice, "/Work/Plan.md", auto: true);

        await EditAsync(alice, "Plan.md", "# Plan\n\nsecond\n");
        await Follower.FlushAsync(Ct);
        Assert.Contains("second", await CopyAsync(code));
        Assert.False((await StateAsync(alice, "/Work/Plan.md")).Older);

        await EditAsync(alice, "Plan.md", "# Plan\n\nthird\n");
        await Follower.FlushAsync(Ct);
        Assert.Contains("third", await CopyAsync(code));

        var vault = (await OpenAsync(alice)).Access.Vault;
        var log = (await Store.ReadAsync(null, vault, Ct)).Record.Log;
        Assert.Equal([(PublishingKinds.Published, (string?)null), (PublishingKinds.Updated, UpdateReasons.Auto)], log.Select(l => (l.Kind, l.Reason)));
    }

    [Fact]
    public async Task A_copy_that_doesnt_follow_stays_as_it_was()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n\nfirst\n");
        var code = await PublishAsync(alice, "/Work/Plan.md", auto: false);

        await EditAsync(alice, "Plan.md", "# Plan\n\nsecond\n");
        await Follower.FlushAsync(Ct);

        Assert.Contains("first", await CopyAsync(code));
        Assert.True((await StateAsync(alice, "/Work/Plan.md")).Older);
    }

    [Fact]
    public async Task A_bundle_whose_notes_changed_waits_for_its_owner()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Work");
        await alice.CreateAsync("A.md", "# A\n");
        await alice.CreateAsync("B.md", "# B\n");
        await alice.CreateAsync("Plan.md", "# Plan\n\n[[A]]\n");
        var code = await PublishAsync(alice, "/Work/Plan.md", auto: true, depth: 1);

        await EditAsync(alice, "A.md", "# A\n\nedited\n");
        await Follower.FlushAsync(Ct);
        Assert.Contains("edited", await CopyAsync(code) + string.Concat((await Store.OpenCopyAsync(code, Ct))!.Value.Copy.Notes!.Select(n => n.Markdown)));

        await EditAsync(alice, "Plan.md", "# Plan\n\n[[A]] and [[B]]\n");
        await Follower.FlushAsync(Ct);
        Assert.DoesNotContain("[[B]]", await CopyAsync(code));
        Assert.DoesNotContain("and", await CopyAsync(code));
        Assert.True((await StateAsync(alice, "/Work/Plan.md")).Older);
    }

    [Fact]
    public async Task The_owner_turns_following_on_and_off_over_the_api()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Work");
        await alice.CreateAsync("Plan.md", "# Plan\n\nfirst\n");
        var code = await PublishAsync(alice, "/Work/Plan.md", auto: false);
        var url = "/api/publications/Work/Plan.md";

        using (var on = await alice.SendAsync(HttpMethod.Patch, url, new { auto = true })) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        Assert.True((await RestClient.JsonAsync(await alice.GetAsync(url)))["auto"]!.GetValue<bool>());
        await EditAsync(alice, "Plan.md", "# Plan\n\nsecond\n");
        await Follower.FlushAsync(Ct);
        Assert.Contains("second", await CopyAsync(code));

        using (var off = await alice.SendAsync(HttpMethod.Patch, url, new { auto = false })) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);
        Assert.False((await RestClient.JsonAsync(await alice.GetAsync(url)))["auto"]!.GetValue<bool>());
        await EditAsync(alice, "Plan.md", "# Plan\n\nthird\n");
        await Follower.FlushAsync(Ct);
        Assert.Contains("second", await CopyAsync(code));
    }
}
