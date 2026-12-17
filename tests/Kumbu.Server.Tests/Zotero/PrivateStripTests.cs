// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Proposals;
using Kumbu.Server.Publishing;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Publishing;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Zotero;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>Private parts of Zotero items (Zotero items design §6, ADR 0194): the moment a vault stops being hers alone (an
/// invitation, a WebDAV share, another person's key, a copy into a shared vault) the annotations and notes tagged private
/// leave it at once, from the note's text, its sealed source, its history, the trash and its checkpoints; a publication
/// never carries them; undoing the share doesn't bring them back, her next update in a vault that is hers alone does.</summary>
[Collection("app")]
public sealed class PrivateStripTests(KumbuAppFactory app)
{
    private const string AnnaKey = "AnnaKeyAnnaKeyAnnaKey001";

    private const string Title = "Attention Is All You Need", Other = "Deep Residual Learning";

    private const string Public = "Scaled dot-product attention", PrivateAnnotation = "a thought of my own", PrivateNote = "my own secret reading note";

    private const string Paper = "/Papers/" + Title + ".md";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private FakeZoteroWorld World { get; } = new();

    private FakeTimeProvider Time { get; } = new(DateTimeOffset.Parse("2037-03-02T10:00:00Z"));

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private ZoteroKeys Keys => app.PublicApi.Services.GetRequiredService<ZoteroKeys>();

    private sealed record Person(RestClient Client, EncryptedNoteStore Store, ZoteroItems Items, Shell Shell);

    /// <summary>Her session, as ZoteroItemsTests makes it, the store relinking as the server's does (<paramref name="relink"/>
    /// false: not at all, a store that never waits on the Zotero items' lock); <paramref name="beforeRelink"/> runs right
    /// after a commit, before the relink.</summary>
    private async Task<Person> PersonAsync(RestClient client, string? apiKey = AnnaKey, bool relink = true, Func<Task>? beforeRelink = null)
    {
        if (apiKey is not null) await Keys.SetAsync(client.User.Id, client.UserKey, apiKey, await World.KeyAsync(apiKey, Ct), Ct);
        var caller = RequestCaller.ForSession(client.User, client.UserKey, DateTime.UtcNow, true, Catalog);
        ZoteroItems? relinking = null;
        async Task Relink(string vault, CancellationToken ct)
        {
            if (beforeRelink is not null) await beforeRelink();
            await relinking!.RelinkAsync(vault, ct);
        }

        var store = new EncryptedNoteStore(Catalog, caller.Credential, null, null, null, null, null) { RelinkArticles = relink ? Relink : null };

        var options = Options.Create(new KumbuOptions { Zotero = new ZoteroOptions { Enabled = true } });
        var items = relinking = new ZoteroItems(World, Keys, store, caller, app.Database, options, new FetchLimits(options, Time), new FetchLimits(options, Time), Time);
        return new Person(client, store, items, new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller)));
    }

    /// <summary>Anna's library: the paper with a public annotation, one tagged private and a child note tagged Private; and
    /// a second paper with a private annotation of its own.</summary>
    private void Library()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("ANNAITM1", Title, doi: "10.48550/arXiv.1706.03762", date: "2017");
        library.AddPdf("ANNAITM1", "ANNAPDF1", PdfJobTests.Pdf("Anna's copy"));
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN1", Public, "the key idea", "3");
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN2", PrivateAnnotation, null, "5", "private");
        library.AddNote("ANNAITM1", "ANNANOT1", $"<p>{PrivateNote}</p>", "Private");
        library.Add("ANNAITM2", Other, doi: "10.1109/CVPR.2016.90", date: "2016");
        library.AddAnnotation("ANNAITM2", "ANNAITM2", "ANNAANN3", "Identity shortcuts", null, "1");
        library.AddAnnotation("ANNAITM2", "ANNAITM2", "ANNAANN4", PrivateAnnotation + " on residuals", null, "2", "PRIVATE");
    }

    /// <summary>Anna's own vault "Papers" holding the paper, updated once (so its history holds the private text), the second
    /// paper in the trash, and a checkpoint of the vault: every place the private text lies while the vault is hers alone.</summary>
    private async Task<Person> AnnaAsync()
    {
        Library();
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"));
        Assert.All(await anna.Items.AddAsync(["ANNAITM1", "ANNAITM2"], "/Papers", Ct), o => Assert.Null(o.Refusal));
        World.Library(AnnaKey, "users/101").Set("ANNAITM1", "abstractNote", "Transformers.");
        Assert.Null(Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct)).Refusal);
        var rm = await anna.Shell.RunAsync($"rm \"/Papers/{Other}.md\"", Ct);
        Assert.False(rm.IsError, rm.Output);
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.True(await anna.Store.TryAddCheckpointAsync(
            new Checkpoint("before", P("/Papers"), true, "Anna", Time.GetUtcNow().UtcDateTime, [new CheckpointNote(note.Path, note.Version)]) { Ref = WriterRef.Server },
            [new Note(note.Path, note.Content)], Ct));

        // Hers alone: everything is there, in each place.
        Assert.Contains(PrivateAnnotation, note.Content, StringComparison.Ordinal);
        Assert.Contains(PrivateNote, note.Content, StringComparison.Ordinal);
        Assert.NotEmpty(note.History);
        Assert.Contains(Texts(await EverywhereAsync(anna)), Leaks);
        return anna;
    }

    private static bool Leaks(string text) => text.Contains(PrivateAnnotation, StringComparison.Ordinal) || text.Contains(PrivateNote, StringComparison.Ordinal);

    private static IEnumerable<string> Texts(IEnumerable<(string Where, string Text)> found) => found.Select(f => f.Text);

    /// <summary>Every text of the vault a member could read: each note's current text, sealed source and history, the
    /// trash's the same, the checkpoints' texts, and the vault's proposals.</summary>
    private async Task<List<(string Where, string Text)>> EverywhereAsync(Person person, string vault = "Papers")
    {
        var found = new List<(string, string)>();
        void Note(string where, StoredNote note)
        {
            found.Add(($"{where} {note.Path.Value}", note.Content));
            if (note.Source is { } source) found.Add(($"{where} source {note.Path.Value}", JsonSerializer.Serialize(source)));
            found.AddRange(note.History.Select(h => ($"{where} history {note.Path.Value}", h.Content)));
        }

        var root = P("/" + vault);
        foreach (var path in await person.Store.ListNotesUnderAsync(root, Ct)) Note("note", (await person.Store.GetAsync(path, Ct))!);
        foreach (var trashed in await person.Store.ListTrashAsync(root, Ct)) Note("trash", trashed.Note);
        foreach (var checkpoint in await person.Store.ListCheckpointsAsync(root, Ct))
        {
            found.AddRange((await person.Store.ReadCheckpointAsync(checkpoint, Ct)).Select(n => ($"checkpoint {checkpoint.Name} {n.Path.Value}", n.Content)));
        }

        var vaultId = (await person.Store.UnlockedVaultsAsync(Ct)).Single(a => a.Name == vault);
        var proposals = app.PublicApi.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>();
        foreach (var doc in await proposals.Docs.Find(d => d.Vault == vaultId.Id && d.State == ProposalStates.Open).ToListAsync(Ct))
        {
            found.AddRange(Kumbu.Server.Proposals.Proposals.Open(vaultId.Vault, doc).Notes.Select(n => ($"proposal {n.Path}", n.Content + JsonSerializer.Serialize(n.Source))));
        }

        return found;
    }

    /// <summary>Nothing of the private text anywhere in the vault; what isn't private stays, and the source still knows
    /// which parts were private, so that her next update leaves them out.</summary>
    private async Task AssertStrippedAsync(Person anna, string vault = "Papers")
    {
        var leaks = (await EverywhereAsync(anna, vault)).Where(f => Leaks(f.Text)).Select(f => f.Where).ToList();
        Assert.Empty(leaks);
        var note = (await anna.Store.GetAsync(P($"/{vault}/{Title}.md"), Ct))!;
        Assert.Contains(Public, note.Content, StringComparison.Ordinal);
        Assert.Contains("Transformers.", note.Content, StringComparison.Ordinal);
        Assert.Empty(note.History);
        Assert.Equal(WriterRef.ForSource(NoteSources.Zotero), note.Ref);
        var block = Assert.Single(note.Source!.Zotero!.Blocks);
        Assert.Equal(["ANNAANN2", "ANNANOT1"], block.PrivateKeys.Order(StringComparer.Ordinal));
        Assert.Equal(["ANNAANN1"], block.Annotations.Select(a => a.Key));
        Assert.Empty(block.Notes);
        // The PDF is the note's still.
        Assert.NotNull(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(note.Path), Ct));
    }

    private static async Task<string> InviteAsync(RestClient owner, string vault = "Papers")
    {
        using var response = await owner.SendAsync(HttpMethod.Post, $"/api/vaults/{vault}/invitations", new { password = RestClient.Password, label = "Ben", role = "write" });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await RestClient.JsonAsync(response))["id"]!.GetValue<string>();
    }

    private IMongoCollection<MembershipDocument> MembershipDocs => app.Database.GetCollection<MembershipDocument>(Memberships.CollectionName);

    /// <summary>While <paramref name="times"/> strips are worked out, the paper moves away and back before each is
    /// written, by a store of her own that never waits on the Zotero items' lock: the strip loses its race that often.</summary>
    private async Task<Action<StoredNote>> RaceAsync(RestClient client, int times)
    {
        var mover = await PersonAsync(client, apiKey: null, relink: false);
        await mover.Store.UnlockedVaultsAsync(Ct);
        var left = times;
        return note =>
        {
            if (!note.Path.Value.EndsWith(Title + ".md", StringComparison.Ordinal) || !Leaks(note.Content) || Interlocked.Decrement(ref left) < 0) return;
            foreach (var command in new[] { $"mv \"{Paper}\" \"/Papers/Moved.md\"", $"mv \"/Papers/Moved.md\" \"{Paper}\"" })
            {
                var moved = mover.Shell.RunAsync(command, Ct).GetAwaiter().GetResult();
                Assert.False(moved.IsError, moved.Output);
            }
        };
    }

    [Fact]
    public async Task Invite_strips_before_invitee_can_read()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        long? membersAtStrip = null;
        PrivateStrip.Computing[vaultId] = note =>
        {
            if (Leaks(note.Content)) membersAtStrip ??= MembershipDocs.CountDocuments(m => m.Vault == vaultId);
        };

        // An open invitation counts: nobody has accepted it, and everything private is gone already.
        try
        {
            await InviteAsync(anna.Client);
        }
        finally
        {
            PrivateStrip.Computing.TryRemove(vaultId, out _);
        }

        // Stripped while the vault was hers alone yet: no invitation existed when the private text was taken out.
        Assert.Equal(0, membersAtStrip);
        await AssertStrippedAsync(anna);
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Equal(PrivateStrip.Message, note.Message);
    }

    [Fact]
    public async Task Strip_that_keeps_losing_its_race_refuses_the_invitation()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        PrivateStrip.Computing[vaultId] = await RaceAsync(anna.Client, int.MaxValue);

        HttpStatusCode status;
        string body;
        try
        {
            using var response = await anna.Client.SendAsync(HttpMethod.Post, "/api/vaults/Papers/invitations", new { password = RestClient.Password, label = "Ben", role = "write" });
            status = response.StatusCode;
            body = await response.Content.ReadAsStringAsync(Ct);
        }
        finally
        {
            PrivateStrip.Computing.TryRemove(vaultId, out _);
        }

        // Fails closed: no invitation, and the vault hers alone still, its text as it was.
        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains(PrivateStrip.FailedSentence("Papers"), body, StringComparison.Ordinal);
        Assert.Equal(0, await MembershipDocs.CountDocumentsAsync(m => m.Vault == vaultId, cancellationToken: Ct));
        Assert.False(await PrivateStrip.SharedAsync(app.Database, vaultId, Ct));
    }

    /// <summary>After the grant's commit of <paramref name="vaultId"/>, before its strip, the paper moves (by a store that
    /// doesn't relink, so its PDF link is stale and the strip has something to write); then it moves away and back before
    /// every write of that strip, which loses its race each time.</summary>
    private async Task LoseStripAfterGrantAsync(RestClient owner, string vaultId)
    {
        var mover = await PersonAsync(owner, apiKey: null, relink: false);
        await mover.Store.UnlockedVaultsAsync(Ct);
        async Task MoveAsync(string from, string to)
        {
            var moved = await mover.Shell.RunAsync($"mv \"{from}\" \"{to}\"", Ct);
            Assert.False(moved.IsError, moved.Output);
        }

        var granted = false;
        hooked.Add(vaultId);
        PrivateStrip.Granted[vaultId] = async () =>
        {
            await MoveAsync(Paper, "/Papers/Moved.md");
            granted = true;
        };
        PrivateStrip.Computing[vaultId] = note =>
        {
            if (!granted || !note.Path.Value.EndsWith("/Moved.md", StringComparison.Ordinal)) return;
            MoveAsync("/Papers/Moved.md", "/Papers/Moved again.md").GetAwaiter().GetResult();
            MoveAsync("/Papers/Moved again.md", "/Papers/Moved.md").GetAwaiter().GetResult();
        };
    }

    /// <summary>The vaults this test hooked (<see cref="LoseStripAfterGrantAsync"/>).</summary>
    private readonly List<string> hooked = [];

    private void Unhook()
    {
        foreach (var id in hooked)
        {
            PrivateStrip.Granted.TryRemove(id, out _);
            PrivateStrip.Computing.TryRemove(id, out _);
        }
    }

    private async Task<(HttpStatusCode Status, string Body)> SendAsync(RestClient client, HttpMethod method, string path, object body)
    {
        try
        {
            using var response = await client.SendAsync(method, path, body);
            return (response.StatusCode, await response.Content.ReadAsStringAsync(Ct));
        }
        finally
        {
            Unhook();
        }
    }

    private async Task AssertNothingPrivateAsync(Person anna) => Assert.DoesNotContain(await EverywhereAsync(anna), f => Leaks(f.Text));

    [Fact]
    public async Task Invitation_whose_strip_cannot_finish_is_withdrawn()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        await LoseStripAfterGrantAsync(anna.Client, vaultId);

        var (status, body) = await SendAsync(anna.Client, HttpMethod.Post, "/api/vaults/Papers/invitations", new { password = RestClient.Password, label = "Ben", role = "write" });

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains(PrivateStrip.FailedSentence("Papers"), body, StringComparison.Ordinal);
        // The invitation was made, and withdrawn: the vault is hers alone again, as the answer says.
        Assert.Equal(MembershipStatus.Revoked, (await MembershipDocs.Find(m => m.Vault == vaultId).SingleAsync(Ct)).Status);
        Assert.False(await PrivateStrip.SharedAsync(app.Database, vaultId, Ct));
        await AssertNothingPrivateAsync(anna);
    }

    [Fact]
    public async Task Dav_share_whose_strip_cannot_finish_is_revoked()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        await LoseStripAfterGrantAsync(anna.Client, vaultId);

        var (status, body) = await SendAsync(anna.Client, HttpMethod.Post, "/api/dav-shares", new { label = "Laptop", vaults = new Dictionary<string, string> { ["Papers"] = "write" } });

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains(PrivateStrip.FailedSentence("Papers"), body, StringComparison.Ordinal);
        Assert.False(await PrivateStrip.SharedAsync(app.Database, vaultId, Ct));
        using var shares = await anna.Client.GetAsync("/api/dav-shares");
        Assert.All((await RestClient.JsonAsync(shares))["shares"]!.AsArray(), s => Assert.NotNull(s!["revokedAt"]));
        await AssertNothingPrivateAsync(anna);
    }

    [Fact]
    public async Task Member_key_whose_strip_cannot_finish_is_revoked()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        var ben = await RestClient.NewAsync(app.PublicApi, "Own");
        await anna.Client.ShareWithAsync(ben, "Shared");
        await LoseStripAfterGrantAsync(anna.Client, vaultId);

        var (status, body) = await SendAsync(ben, HttpMethod.Post, "/api/keys", new { name = "Agent", vaults = new Dictionary<string, string> { ["Shared"] = "read" } });

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains(PrivateStrip.FailedSentence("Shared"), body, StringComparison.Ordinal);
        // His key was made and revoked: no key of his reaches the vault.
        var slots = app.Database.GetCollection<SlotDocument>("slots");
        Assert.False(await slots.Find(s => s.Vault == vaultId && s.Kind == SlotDocument.ApiKey).AnyAsync(Ct));
        using var keys = await ben.GetAsync("/api/keys");
        Assert.All((await RestClient.JsonAsync(keys)).AsArray(), k => Assert.NotNull(k!["revokedAt"]));
        await AssertNothingPrivateAsync(anna);
    }

    [Fact]
    public async Task Member_connection_whose_strip_cannot_finish_loses_its_code()
    {
        const string callback = "https://claude.test/cb";
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        var ben = await RestClient.NewAsync(app.PublicApi, "Own");
        await anna.Client.ShareWithAsync(ben, "Shared");
        string id;
        using (var created = await ben.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { ["Shared"] = "read" } }))
        {
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
            id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        }

        var flow = await Kumbu.Server.Tests.OAuth.OAuthFlow.StartAsync(app.PublicApi, ben, id, await Kumbu.Server.Tests.OAuth.OAuthFlow.RegisterAsync(app.PublicApi, callback), callback);
        await LoseStripAfterGrantAsync(anna.Client, vaultId);

        var (status, body) = await SendAsync(ben, HttpMethod.Post, $"/api/oauth/requests/{flow.RequestId}/decision", new { allow = true });

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.Contains(PrivateStrip.FailedSentence("Shared"), body, StringComparison.Ordinal);
        // The code's slots are gone, and the app never saw the code.
        var slots = app.Database.GetCollection<SlotDocument>("slots");
        Assert.False(await slots.Find(s => s.Vault == vaultId && s.Kind == SlotDocument.Connection).AnyAsync(Ct));
        var connection = await app.Database.GetCollection<ConnectionDocument>(Connections.CollectionName).Find(c => c.Id == id).SingleAsync(Ct);
        Assert.Equal(ConnectionReasons.PrivateStrip, connection.TokensRevokedReason);
        await AssertNothingPrivateAsync(anna);
    }

    [Fact]
    public async Task Strip_that_lost_its_race_once_is_tried_again()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        PrivateStrip.Computing[vaultId] = await RaceAsync(anna.Client, 1);

        try
        {
            await InviteAsync(anna.Client);
        }
        finally
        {
            PrivateStrip.Computing.TryRemove(vaultId, out _);
        }

        await AssertStrippedAsync(anna);
    }

    [Fact]
    public async Task Read_only_vault_is_stripped_too()
    {
        var anna = await AnnaAsync();
        // Her own mark keeps writers out (ADR 0147); the strip, which only takes text out, passes it.
        using (var marked = await anna.Client.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Papers", readOnly = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);

        await InviteAsync(anna.Client);

        await AssertStrippedAsync(anna);
    }

    [Fact]
    public async Task Update_racing_an_invitation_writes_nothing_private()
    {
        // A paper with nothing private yet, added while the vault is hers alone; then a private annotation in Zotero.
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("ANNAITM1", Title, doi: "10.48550/arXiv.1706.03762", date: "2017");
        library.AddAnnotation("ANNAITM1", "ANNAITM1", "ANNAANN1", Public, null, "1");
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"));
        Assert.All(await anna.Items.AddAsync(["ANNAITM1"], "/Papers", Ct), o => Assert.Null(o.Refusal));
        library.AddAnnotation("ANNAITM1", "ANNAITM1", "ANNAANN2", PrivateAnnotation, null, "2", "private");
        World.Library(AnnaKey, "users/101").Set("ANNAITM1", "abstractNote", "Transformers.");

        // Her update asks Zotero; while it waits for the answer, she invites someone (the strip finds nothing to take out).
        var asked = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var answer = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        World.Pause = async _ =>
        {
            asked.TrySetResult();
            await answer.Task;
        };
        var update = anna.Items.UpdateAsync(Paper, null, Ct);
        await asked.Task;
        await InviteAsync(anna.Client);
        answer.SetResult();

        Assert.Null(Assert.Single(await update).Refusal);
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Contains("Transformers.", note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(await EverywhereAsync(anna), f => Leaks(f.Text));
    }

    [Fact]
    public async Task Invite_takes_zotero_notes_out_of_open_proposals()
    {
        var anna = await AnnaAsync();
        var proposals = app.PublicApi.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>();
        var vault = (await anna.Store.UnlockedVaultsAsync(Ct)).Single(a => a.Name == "Papers").Vault;
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        var zotero = new SealedProposalNote(Paper, note.Version, note.Content, note.Content + "\nMore.\n", null, note.Source);
        var plain = new SealedProposalNote("/Papers/plan.md", null, null, "A plan.\n", null);
        ProposalContent Of(params SealedProposalNote[] notes) => new("Agent", "Agent", true, WriterRef.Session, null, null, notes);
        var only = await proposals.SaveAsync(null, anna.Client.User.Id, "strip-agent", vault, Of(zotero), Ct);
        var mixed = await proposals.SaveAsync(null, anna.Client.User.Id, "strip-agent", vault, Of(zotero, plain), Ct);

        await InviteAsync(anna.Client);

        await AssertStrippedAsync(anna);
        // A proposal of the Zotero note alone is withdrawn, its content gone; another keeps what isn't a Zotero note.
        var withdrawn = await proposals.Docs.Find(d => d.Id == only.Id).SingleAsync(Ct);
        Assert.Equal(ProposalStates.Withdrawn, withdrawn.State);
        Assert.Null(withdrawn.Blob);
        var kept = await proposals.Docs.Find(d => d.Id == mixed.Id).SingleAsync(Ct);
        Assert.Equal(ProposalStates.Open, kept.State);
        Assert.Equal(1, kept.Notes);
        Assert.Equal(["/Papers/plan.md"], Kumbu.Server.Proposals.Proposals.Open(vault, kept).Notes.Select(n => n.Path));
    }

    private async Task PutPlainAsync(RestClient client, string path, string content)
    {
        using var put = await client.SendAsync(HttpMethod.Put, "/api/notes" + Uri.EscapeDataString(path).Replace("%2F", "/"), new { content });
        Assert.True(put.IsSuccessStatusCode, await put.Content.ReadAsStringAsync(Ct));
    }

    [Fact]
    public async Task Checkpoint_of_a_purged_note_whose_path_another_note_took_keeps_no_private_text()
    {
        var anna = await AnnaAsync();
        var rm = await anna.Shell.RunAsync($"rm \"{Paper}\"", Ct);
        Assert.False(rm.IsError, rm.Output);
        await anna.Store.PurgeTrashAsync("Papers", null, Ct);
        await PutPlainAsync(anna.Client, Paper, "My own note now.\n");

        await InviteAsync(anna.Client);

        await AssertNothingPrivateAsync(anna);
        // The checkpoint's Zotero text went: what lies at the path now is another note.
        var checkpoint = Assert.Single(await anna.Store.ListCheckpointsAsync(P("/Papers"), Ct));
        Assert.Empty(await anna.Store.ReadCheckpointAsync(checkpoint, Ct));
    }

    [Fact]
    public async Task Checkpoint_of_a_moved_note_whose_old_path_another_note_took_keeps_no_private_text()
    {
        var anna = await AnnaAsync();
        var mv = await anna.Shell.RunAsync($"mv \"{Paper}\" \"/Papers/Moved.md\"", Ct);
        Assert.False(mv.IsError, mv.Output);
        await PutPlainAsync(anna.Client, Paper, "My own note now.\n");

        await InviteAsync(anna.Client);

        await AssertNothingPrivateAsync(anna);
        var checkpoint = Assert.Single(await anna.Store.ListCheckpointsAsync(P("/Papers"), Ct));
        Assert.Empty(await anna.Store.ReadCheckpointAsync(checkpoint, Ct));
    }

    [Fact]
    public async Task Checkpoint_made_while_a_strip_is_worked_out_keeps_no_private_text()
    {
        var anna = await AnnaAsync();
        var vaultId = await anna.Client.VaultIdAsync();
        var before = (await anna.Store.GetAsync(P(Paper), Ct))!;
        var made = false;
        // Once the first strip is done, a checkpoint of the text from before is made while the second one, after the
        // invitation's commit, is worked out: that strip changes no note, and still has to see it.
        PrivateStrip.Computing[vaultId] = note =>
        {
            if (made || Leaks(note.Content) || note.Path != before.Path) return;
            made = true;
            Assert.True(anna.Store.TryAddCheckpointAsync(
                new Checkpoint("meanwhile", P("/Papers"), true, "Anna", Time.GetUtcNow().UtcDateTime, [new CheckpointNote(before.Path, before.Version)]) { Ref = WriterRef.Server },
                [new Note(before.Path, before.Content)], Ct).GetAwaiter().GetResult());
        };

        try
        {
            await InviteAsync(anna.Client);
        }
        finally
        {
            PrivateStrip.Computing.TryRemove(vaultId, out _);
        }

        Assert.True(made);
        await AssertNothingPrivateAsync(anna);
    }

    [Fact]
    public async Task Checkpoint_whose_texts_were_read_before_a_strip_and_saved_after_it_keeps_no_private_text()
    {
        var anna = await AnnaAsync();
        // The checkpoint's texts are read while the vault is hers alone, and it is saved once both strips of the
        // invitation are done: what it saves of a source's note is that note as it is then.
        var before = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.True(Leaks(before.Content));

        await InviteAsync(anna.Client);
        Assert.True(await anna.Store.TryAddCheckpointAsync(
            new Checkpoint("late", P("/Papers"), true, "Anna", Time.GetUtcNow().UtcDateTime, [new CheckpointNote(before.Path, before.Version)]) { Ref = WriterRef.Server },
            [new Note(before.Path, before.Content)], Ct));

        await AssertNothingPrivateAsync(anna);
        var late = Assert.Single(await anna.Store.ListCheckpointsAsync(P("/Papers"), Ct), c => c.Name == "late");
        var held = Assert.Single(await anna.Store.ReadCheckpointAsync(late, Ct));
        var now = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Equal(now.Content, held.Content);
        Assert.Equal(now.Version, Assert.Single(late.Notes).Version);
    }

    [Fact]
    public async Task No_private_text_anywhere_after_invite()
    {
        var anna = await AnnaAsync();

        await InviteAsync(anna.Client);

        await AssertStrippedAsync(anna);
        // The trashed paper too, its private annotation gone, its other one kept; it comes back stripped.
        var trashed = Assert.Single(await anna.Store.ListTrashAsync(P("/Papers"), Ct), t => t.Note.Source is not null);
        Assert.Contains("Identity shortcuts", trashed.Note.Content, StringComparison.Ordinal);
        Assert.Equal(["ANNAANN4"], trashed.Note.Source!.Zotero!.Blocks.Single().PrivateKeys);
        var restore = await anna.Shell.RunAsync($"restore \"/Papers/{Other}.md\"", Ct);
        Assert.False(restore.IsError, restore.Output);
        Assert.DoesNotContain(PrivateAnnotation, (await anna.Store.GetAsync(P($"/Papers/{Other}.md"), Ct))!.Content, StringComparison.Ordinal);
        // The checkpoint holds the note as it is now.
        var checkpoint = Assert.Single(await anna.Store.ListCheckpointsAsync(P("/Papers"), Ct));
        Assert.Equal((await anna.Store.GetAsync(P(Paper), Ct))!.Content, Assert.Single(await anna.Store.ReadCheckpointAsync(checkpoint, Ct)).Content);
    }

    [Fact]
    public async Task Share_dialog_hears_of_private_parts_until_they_are_gone()
    {
        var anna = await AnnaAsync();
        async Task<int> CountAsync()
        {
            using var response = await anna.Client.GetAsync("/api/zotero/private?vault=Papers");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return (await RestClient.JsonAsync(response))["count"]!.GetValue<int>();
        }

        Assert.Equal(1, await CountAsync());
        await InviteAsync(anna.Client);
        Assert.Equal(0, await CountAsync());
        using var nowhere = await anna.Client.GetAsync("/api/zotero/private?vault=Nowhere");
        Assert.Equal(HttpStatusCode.NotFound, nowhere.StatusCode);
    }

    [Fact]
    public async Task Dav_share_strips()
    {
        var anna = await AnnaAsync();

        using var created = await anna.Client.SendAsync(HttpMethod.Post, "/api/dav-shares", new { label = "Laptop", vaults = new Dictionary<string, string> { ["Papers"] = "write" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        await AssertStrippedAsync(anna);
    }

    [Fact]
    public async Task Other_persons_key_strips()
    {
        var anna = await AnnaAsync();
        var ben = await RestClient.NewAsync(app.PublicApi, "Own");
        // A membership made without an invitation (no route does so, a test may): the vault is Anna's alone in its text yet.
        await anna.Client.ShareWithAsync(ben, "Shared");
        Assert.Contains(PrivateAnnotation, (await anna.Store.GetAsync(P(Paper), Ct))!.Content, StringComparison.Ordinal);

        using var created = await ben.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Agent", vaults = new Dictionary<string, string> { ["Shared"] = "read" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        await AssertStrippedAsync(anna);
    }

    [Fact]
    public async Task Own_agent_key_does_not_strip()
    {
        var anna = await AnnaAsync();

        using var created = await anna.Client.SendAsync(HttpMethod.Post, "/api/keys", new { name = "Agent", vaults = new Dictionary<string, string> { ["Papers"] = "write" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Contains(PrivateAnnotation, note.Content, StringComparison.Ordinal);
        Assert.Contains(PrivateNote, note.Content, StringComparison.Ordinal);
        Assert.NotEmpty(note.History);
        Assert.False(await PrivateStrip.SharedAsync(app.Database, (await anna.Client.VaultIdAsync()), Ct));
    }

    [Fact]
    public async Task Copy_into_shared_vault_strips_copy_only()
    {
        var anna = await AnnaAsync();
        using (var made = await anna.Client.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Group" })) Assert.True(made.IsSuccessStatusCode);
        var ben = await RestClient.NewAsync(app.PublicApi, "Own");
        var groupId = (await Catalog.FindForUserAsync(anna.Client.User.Id, anna.Client.UserKey, "Group", Ct))!;
        await app.PublicApi.Services.GetRequiredService<Memberships>().GrantAsync(
            anna.Client.User.Id, anna.Client.UserKey, groupId, ben.User.Id, ben.UserKey, "Group", "Ben", MemberRole.Write, Ct);
        // What the copy holds the moment it is committed, before anything after the commit (the relink) runs.
        Person? me = null;
        string? atCommit = null;
        anna = me = await PersonAsync(anna.Client, beforeRelink: async () => atCommit ??= (await me!.Store.GetAsync(P($"/Group/{Title}.md"), Ct))?.Content);

        var cp = await anna.Shell.RunAsync($"cp \"{Paper}\" \"/Group/{Title}.md\"", Ct);

        Assert.False(cp.IsError, cp.Output);
        Assert.NotNull(atCommit);
        Assert.False(Leaks(atCommit), atCommit);
        var copy = (await anna.Store.GetAsync(P($"/Group/{Title}.md"), Ct))!;
        Assert.Equal(NoteSources.Zotero, copy.Source?.Type);
        Assert.DoesNotContain(PrivateAnnotation, copy.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(PrivateNote, JsonSerializer.Serialize(copy.Source), StringComparison.Ordinal);
        Assert.DoesNotContain(await EverywhereAsync(anna, "Group"), f => Leaks(f.Text));
        // Her own vault keeps them.
        Assert.Contains(PrivateAnnotation, (await anna.Store.GetAsync(P(Paper), Ct))!.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Copy_racing_an_invitation_brings_nothing_private()
    {
        var anna = await AnnaAsync();
        using (var made = await anna.Client.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Group" })) Assert.True(made.IsSuccessStatusCode);
        var groupId = (await Catalog.FindForUserAsync(anna.Client.User.Id, anna.Client.UserKey, "Group", Ct))!;
        anna = await PersonAsync(anna.Client);
        // Group is hers alone when the copy asks; she invites someone before the copy is written. Where the copy holds the
        // Zotero items' lock, the invitation's strip waits for it and strips the copy; where it doesn't, the invitation is
        // made, stripped (nothing yet) and done before the copy lands.
        Task<string>? invite = null;
        PrivateStrip.CopyAsked[groupId] = async () =>
        {
            if (invite is not null) return;
            invite = InviteAsync(anna.Client, "Group");
            if (!ZoteroItems.Held(groupId)) await invite;
        };

        try
        {
            var cp = await anna.Shell.RunAsync($"cp \"{Paper}\" \"/Group/{Title}.md\"", Ct);
            Assert.False(cp.IsError, cp.Output);
        }
        finally
        {
            PrivateStrip.CopyAsked.TryRemove(groupId, out _);
        }

        Assert.NotNull(invite);
        await invite;
        Assert.True(await PrivateStrip.SharedAsync(app.Database, groupId, Ct));
        Assert.DoesNotContain(await EverywhereAsync(anna, "Group"), f => Leaks(f.Text));
    }

    [Fact]
    public async Task Publish_never_carries_private()
    {
        var anna = await AnnaAsync();
        var access = (await anna.Store.UnlockedVaultsAsync(Ct)).Single(a => a.Name == "Papers");

        var published = await app.PublicApi.Services.GetRequiredService<Publications>()
            .PublishAsync(access, anna.Store, P(Paper), anna.Client.User.Id, anna.Client.Username, WriterRef.ForOwner(WriterRef.Session, null), KumbuAppFactory.PublicUrl, Ct);

        using var reader = new ReaderApiTests.Reader(app.PublicApi, "203.0.113.61");
        using var read = await reader.PostAsync(ShareCode.Parse(published.Link[(published.Link.IndexOf('#') + 1)..])!);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        var markdown = (await RestClient.JsonAsync(read))["markdown"]!.GetValue<string>();
        Assert.Contains(Public, markdown, StringComparison.Ordinal);
        Assert.False(Leaks(markdown), markdown);
        // Her vault is hers alone still: publishing strips nothing there.
        Assert.Contains(PrivateAnnotation, (await anna.Store.GetAsync(P(Paper), Ct))!.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Unshare_does_not_bring_back()
    {
        var anna = await AnnaAsync();
        var invitation = await InviteAsync(anna.Client);

        using (var withdrawn = await anna.Client.SendAsync(HttpMethod.Delete, $"/api/vaults/Papers/memberships/{invitation}")) Assert.True(withdrawn.IsSuccessStatusCode);

        Assert.False(await PrivateStrip.SharedAsync(app.Database, await anna.Client.VaultIdAsync(), Ct));
        await AssertStrippedAsync(anna);
        // The trash and back, which relinks, composes nothing afresh.
        Assert.False((await anna.Shell.RunAsync($"rm \"{Paper}\"", Ct)).IsError);
        Assert.False((await anna.Shell.RunAsync($"restore \"{Paper}\"", Ct)).IsError);
        Assert.False(Leaks((await anna.Store.GetAsync(P(Paper), Ct))!.Content));
    }

    [Fact]
    public async Task Next_update_by_person_in_unshared_vault_brings_back()
    {
        var anna = await AnnaAsync();
        var invitation = await InviteAsync(anna.Client);
        using (var withdrawn = await anna.Client.SendAsync(HttpMethod.Delete, $"/api/vaults/Papers/memberships/{invitation}")) Assert.True(withdrawn.IsSuccessStatusCode);

        var updated = Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct));

        Assert.Null(updated.Refusal);
        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Contains(PrivateAnnotation, note.Content, StringComparison.Ordinal);
        Assert.Contains(PrivateNote, note.Content, StringComparison.Ordinal);
        Assert.Contains(PrivateNote, JsonSerializer.Serialize(note.Source), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Update_in_shared_vault_keeps_private_text_out_of_the_source()
    {
        var anna = await AnnaAsync();
        await InviteAsync(anna.Client);
        World.Library(AnnaKey, "users/101").Set("ANNAITM1", "abstractNote", "Transformers, all of them.");

        Assert.Null(Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct)).Refusal);

        var note = (await anna.Store.GetAsync(P(Paper), Ct))!;
        Assert.Contains("Transformers, all of them.", note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(await EverywhereAsync(anna), f => Leaks(f.Text));
        // Nothing changed in Zotero since: up to date, nothing written.
        Assert.True(Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct)).Unchanged);
    }
}
