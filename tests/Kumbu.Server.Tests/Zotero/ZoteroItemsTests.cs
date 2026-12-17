// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Attachments;
using Kumbu.Core.Links;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Zotero;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>Adding, joining, updating and removing a block of Zotero items (Zotero items design §3 to §5), against a fake
/// Zotero: one note per work and vault, a block per library item, each person with her own key and no one else's, the
/// home passing on, the PDF beside the note in the same write, and nothing half written when Zotero fails.</summary>
[Collection("app")]
public sealed class ZoteroItemsTests(KumbuAppFactory app)
{
    private const string AnnaKey = "AnnaKeyAnnaKeyAnnaKey001", BenKey = "BenKeyBenKeyBenKeyBen002", CarolKey = "CarolKeyCarolKeyCarol003";

    private const string Doi = "10.48550/arXiv.1706.03762";

    private const string Title = "Attention Is All You Need";

    private static readonly byte[] AnnasPdf = PdfJobTests.Pdf("Anna's copy"), BensPdf = PdfJobTests.Pdf("Ben's copy");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private FakeZoteroWorld World { get; } = new();

    private FakeTimeProvider Time { get; } = new(DateTimeOffset.Parse("2037-03-02T10:00:00Z"));

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private ZoteroKeys Keys => app.PublicApi.Services.GetRequiredService<ZoteroKeys>();

    /// <summary>One person's session: her store and her Zotero items.</summary>
    private sealed record Person(RestClient Client, EncryptedNoteStore Store, ZoteroItems Items, Shell Shell);

    /// <summary>The person as her session, connected to Zotero with <paramref name="apiKey"/> unless it is null.</summary>
    private async Task<Person> PersonAsync(RestClient client, string? apiKey, bool enabled = true, StorageQuota? quota = null)
    {
        if (apiKey is not null) await Keys.SetAsync(client.User.Id, client.UserKey, apiKey, await World.KeyAsync(apiKey, Ct), Ct);
        var caller = RequestCaller.ForSession(client.User, client.UserKey, DateTime.UtcNow, true, Catalog);
        ZoteroItems? relinking = null;
        // As the server's request store relinks: after a copy, the trash and back (Program.cs).
        var store = new EncryptedNoteStore(Catalog, caller.Credential, null, null, null, null, quota) { RelinkArticles = (vault, ct) => relinking!.RelinkAsync(vault, ct) };
        var options = Options.Create(new KumbuOptions { Zotero = new ZoteroOptions { Enabled = enabled } });
        var items = relinking = new ZoteroItems(World, Keys, store, caller, app.Database, options, new FetchLimits(options, Time), new FetchLimits(options, Time), Time);
        World.Calls.Clear();
        return new Person(client, store, items, new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller)));
    }

    /// <summary>Anna's library with the paper, its PDF and two annotations, one tagged private, in her collection "Reading list".</summary>
    private FakeZoteroWorld.LibraryData Anna()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Collections.Add(new ZoteroCollection("COLLRL01", "Reading list", null));
        library.Add("ANNAITM1", Title, doi: Doi, date: "2017-06-12");
        library.Set("ANNAITM1", "collections", new[] { "COLLRL01" });
        library.AddPdf("ANNAITM1", "ANNAPDF1", AnnasPdf);
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN1", "Scaled dot-product attention", "the key idea", "3");
        library.AddAnnotation("ANNAITM1", "ANNAPDF1", "ANNAANN2", "a thought of my own", null, "5", "Private");
        return library;
    }

    /// <summary>Ben's library with the same paper (its DOI spelt otherwise), its PDF and one annotation of his.</summary>
    private FakeZoteroWorld.LibraryData Ben(params (long Id, string Name)[] groups)
    {
        var library = World.Account(BenKey, 202, "ben", false, groups);
        library.Add("BENITEM1", Title, doi: "https://doi.org/" + Doi.ToUpperInvariant(), date: "2017");
        library.AddPdf("BENITEM1", "BENPDF01", BensPdf);
        library.AddAnnotation("BENITEM1", "BENPDF01", "BENANN01", "Multi-head attention", null, "4");
        return library;
    }

    /// <summary>Anna's vault "Papers", shared with Ben as "Shared" at <paramref name="role"/>; both as their sessions.</summary>
    private async Task<(Person Anna, Person Ben)> SharedAsync(MemberRole role = MemberRole.Write, bool benConnected = true)
    {
        var anna = await RestClient.NewAsync(app.PublicApi, "Papers");
        var ben = await RestClient.NewAsync(app.PublicApi, "Own");
        await anna.ShareWithAsync(ben, "Shared", role);
        return (await PersonAsync(anna, AnnaKey), await PersonAsync(ben, benConnected ? BenKey : null));
    }

    private static async Task<StoredNote> NoteAsync(Person person, string path) => (await person.Store.GetAsync(P(path), Ct))!;

    private static ZoteroSource Work(StoredNote note) => note.Source!.Zotero!;

    private static async Task<byte[]> PdfBytesAsync(Person person, string note)
    {
        var pdf = (await person.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(note)), Ct))!;
        return (await StoreAttachments.ReadBytesAsync(person.Store, pdf.Path, pdf.Current, Ct))!;
    }

    private static string PdfLink(string note) => $"[PDF]({MarkdownLink.Encode(ZoteroPaths.PdfFor(P(note)))})";

    private const string Paper = "/Papers/" + Title + ".md", Shared = "/Shared/" + Title + ".md";

    [Fact]
    public async Task Add_makes_note_pdf_and_block()
    {
        Anna();
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);

        var outcome = Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct));

        Assert.Equal(Paper, outcome.Path);
        Assert.Null(outcome.Refusal);
        Assert.Equal("added: PDF stored, your annotations 2", outcome.Line);
        var note = await NoteAsync(anna, Paper);
        Assert.Equal((NoteSources.Zotero, "zotero:doi:" + Doi.ToLowerInvariant()), (note.Source!.Type, note.Source.Item));
        Assert.Equal(WriterRef.ForSource(NoteSources.Zotero), note.Ref);
        var work = Work(note);
        var block = Assert.Single(work.Blocks);
        // Her vault: the block's person is its owner, by no account id.
        Assert.Equal(("users/101", "ANNAITM1", anna.Client.User.Display, ZoteroItems.OwnerPerson), (block.Library, block.Key, block.Heading, block.AddedBy));
        Assert.Equal(["ANNAANN2"], block.PrivateKeys);
        Assert.Equal(0, work.Home);
        Assert.Equal(["Reading list"], work.Collections);
        Assert.Equal("https://www.zotero.org/anna/items/ANNAITM1", work.Address);

        // Her own vault, shared with nobody: everything comes, the private annotation too.
        Assert.Contains("Scaled dot-product attention", note.Content, StringComparison.Ordinal);
        Assert.Contains("a thought of my own", note.Content, StringComparison.Ordinal);
        Assert.Contains("Reading-list", note.Content, StringComparison.Ordinal);
        Assert.Contains("zotero: \"https://www.zotero.org/anna/items/ANNAITM1\"", note.Content, StringComparison.Ordinal);
        Assert.Contains(PdfLink(Paper), note.Content, StringComparison.Ordinal);

        var pdf = (await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(Paper)), Ct))!;
        Assert.Equal(P(Paper), pdf.SourceOf);
        Assert.Equal(WriterRef.ForSource(NoteSources.Zotero), pdf.Ref);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
        Assert.All(World.Calls, c => Assert.Equal(AnnaKey, c.ApiKey));
    }

    [Fact]
    public async Task Pdf_link_follows_the_note()
    {
        Anna().Set("ANNAITM1", "abstractNote", "Transformers.");
        var client = await RestClient.NewAsync(app.PublicApi, "Papers");
        using (var created = await client.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Library" })) Assert.True(created.IsSuccessStatusCode);
        var anna = await PersonAsync(client, AnnaKey);
        Assert.Null(Assert.Single(await anna.Items.AddAsync(["ANNAITM1"], "/Papers", Ct)).Refusal);

        Assert.False((await anna.Shell.RunAsync($"mv \"{Paper}\" /Papers/Attention.md", Ct)).IsError);

        const string moved = "/Papers/Attention.md";
        Assert.Contains(PdfLink(moved), (await NoteAsync(anna, moved)).Content, StringComparison.Ordinal);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, moved));

        // An update composes the link from where the note is now.
        World.Library(AnnaKey, "users/101").Set("ANNAITM1", "abstractNote", "Transformers, all of them.");
        var updated = Assert.Single(await anna.Items.UpdateAsync(moved, null, Ct));
        Assert.Equal("updated: metadata, PDF unchanged, your annotations 2 → 2", updated.Line);
        var note = await NoteAsync(anna, moved);
        Assert.Contains("Transformers, all of them.", note.Content, StringComparison.Ordinal);
        Assert.Contains(PdfLink(moved), note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain(".zotero/Attention Is All You Need", note.Content, StringComparison.Ordinal);

        // A copy into another vault, into a folder of its own, links its own PDF.
        var mkdir = await anna.Shell.RunAsync("mkdir /Library/Read", Ct);
        Assert.False(mkdir.IsError, mkdir.Output);
        var cp = await anna.Shell.RunAsync($"cp {moved} /Library/Read/Attention.md", Ct);
        Assert.False(cp.IsError, cp.Output);
        const string copied = "/Library/Read/Attention.md";
        Assert.Contains(PdfLink(copied), (await NoteAsync(anna, copied)).Content, StringComparison.Ordinal);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, copied));
    }

    /// <summary>Spec §4: who may update a copy's blocks follows §5 by membership in the vault it was copied into.</summary>
    [Fact]
    public async Task Copy_into_another_vault_names_its_blocks_people_there()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        Assert.Null(Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Refusal);
        Assert.Null(Assert.Single(await ben.Items.AddAsync([Doi], "/Shared", Ct)).Refusal);
        // Ben's own vault, shared with Anna as "Bens".
        await ben.Client.ShareWithAsync(anna.Client, "Bens", MemberRole.Write);
        anna = await PersonAsync(anna.Client, AnnaKey);
        ben = await PersonAsync(ben.Client, BenKey);

        var cp = await ben.Shell.RunAsync($"cp \"{Shared}\" \"/Own/{Title}.md\"", Ct);
        Assert.False(cp.IsError, cp.Output);

        // In Ben's vault each block is its own person's still: his is his, Anna's is hers, neither frozen.
        static IEnumerable<(bool Mine, bool Frozen, bool MayUpdate)> Of(ZoteroState state) => state.Blocks.Select(b => (b.Mine, b.Frozen, b.MayUpdate));
        Assert.Equal([(false, false, false), (true, false, true)], Of(await ben.Items.StateAsync($"/Own/{Title}.md", Ct)));
        Assert.Equal([(true, false, true), (false, false, false)], Of(await anna.Items.StateAsync($"/Bens/{Title}.md", Ct)));
        Assert.Null(Assert.Single(await ben.Items.UpdateAsync($"/Own/{Title}.md", null, Ct)).Refusal);
        Assert.Null(Assert.Single(await anna.Items.UpdateAsync($"/Bens/{Title}.md", null, Ct)).Refusal);

        // In a vault of his alone, Anna's block is a leaver's: nobody updates it, and it isn't his to remove as his own.
        using (var made = await ben.Client.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Solo" })) Assert.True(made.IsSuccessStatusCode);
        ben = await PersonAsync(ben.Client, BenKey);
        cp = await ben.Shell.RunAsync($"cp \"{Shared}\" \"/Solo/{Title}.md\"", Ct);
        Assert.False(cp.IsError, cp.Output);
        Assert.Equal([(false, true, false), (true, false, true)], Of(await ben.Items.StateAsync($"/Solo/{Title}.md", Ct)));
    }

    [Fact]
    public async Task Second_library_same_doi_joins_with_block()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        var annas = Assert.Single(await anna.Items.SearchAsync("Attention", null, null, false, "/Papers", Ct));
        Assert.Equal(((string?)null, false, 1), (annas.AlreadyIn, annas.Joins, annas.PrivateCount));
        // A shared vault: her private annotation stays out of it.
        Assert.Equal("added: PDF stored, your annotations 1 (1 private left out)", Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Line);
        Assert.DoesNotContain("a thought of my own", (await NoteAsync(anna, Paper)).Content, StringComparison.Ordinal);

        var hit = Assert.Single(await ben.Items.SearchAsync("Attention", null, null, false, "/Shared", Ct));
        Assert.Equal((Shared, anna.Client.User.Display, true), (hit.AlreadyIn, hit.Home, hit.Joins));
        World.Calls.Clear();

        var outcome = Assert.Single(await ben.Items.AddAsync(["https://doi.org/" + Doi], "/Shared", Ct));

        Assert.Equal((Shared, "joined: your annotations 1"), (outcome.Path, outcome.Line));
        var note = await NoteAsync(anna, Paper);
        var work = Work(note);
        // A shared vault stores no account id: the owner's block is the owner's, his his writer id there.
        Assert.Equal(["users/101", "users/202"], work.Blocks.Select(b => b.Library));
        Assert.Equal(ZoteroItems.OwnerPerson, work.Blocks[0].AddedBy);
        Assert.Matches("^[0-9a-f]{32}$", work.Blocks[1].AddedBy);
        var payload = JsonSerializer.Serialize(note.Source);
        Assert.DoesNotContain(anna.Client.User.Id, payload, StringComparison.Ordinal);
        Assert.DoesNotContain(ben.Client.User.Id, payload, StringComparison.Ordinal);
        Assert.Equal([false, true], (await ben.Items.StateAsync(Shared, Ct)).Blocks.Select(b => b.Mine));
        Assert.Equal((0, "ANNAITM1"), (work.Home, work.HomeItem.Key));
        Assert.Contains($"## Annotations · {ben.Client.User.Display}", note.Content, StringComparison.Ordinal);
        Assert.Contains("Multi-head attention", note.Content, StringComparison.Ordinal);
        Assert.Contains("# " + Title + "\n", note.Content, StringComparison.Ordinal);
        // Nothing else of the note changed: Anna's PDF stays.
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
        Assert.All(World.Calls, c => Assert.Equal(BenKey, c.ApiKey));
        Assert.Equal("Added by a member", note.Message);
    }

    [Fact]
    public async Task Same_library_item_again_is_already_here()
    {
        Anna();
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);
        Assert.Null(Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Refusal);

        var again = await anna.Items.AddAsync(
            ["ANNAITM1", "users/101/ANNAITM1", "zotero://select/library/items/ANNAITM1", "https://www.zotero.org/anna/items/ANNAITM1", Doi.ToUpperInvariant()], "/Papers", Ct);

        Assert.All(again, o => Assert.Equal((ZoteroRefusedException.AlreadyHere, $"Already in {Paper}.", Paper), (o.Code, o.Refusal, o.Path)));
        Assert.Single(await anna.Store.ListNotesUnderAsync(P("/Papers"), Ct), p => p.Value.EndsWith(".md", StringComparison.Ordinal));

        // Another person's library, a library her key doesn't reach, or no item: not in her library.
        var elsewhere = await anna.Items.AddAsync(["https://www.zotero.org/ben/items/ANNAITM1", "groups/7/ANNAITM1", "NOSUCH01", "10.1000/none"], "/Papers", Ct);
        Assert.All(elsewhere, o => Assert.Equal((ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NotInLibrarySentence), (o.Code, o.Refusal)));
    }

    [Fact]
    public async Task Group_block_updated_by_any_group_member_with_write()
    {
        World.Account(AnnaKey, 101, "anna", false, (9, "Reading circle"));
        Ben((9, "Reading circle"));
        var group = World.Library(AnnaKey, "groups/9");
        group.Add("GROUPIT1", "Group paper", date: "2020");
        group.AddPdf("GROUPIT1", "GROUPPDF", AnnasPdf);
        group.AddAnnotation("GROUPIT1", "GROUPPDF", "GROUPAN1", "marked by the circle");
        var (anna, ben) = await SharedAsync();
        Assert.Null(Assert.Single(await anna.Items.AddAsync(["groups/9/GROUPIT1"], "/Papers", Ct)).Refusal);
        const string note = "/Papers/Group paper.md";
        Assert.Equal("Reading circle", Assert.Single(Work(await NoteAsync(anna, note)).Blocks).Heading);

        // The group's block is there: a second member of the group joins nothing.
        var again = Assert.Single(await ben.Items.AddAsync(["zotero://select/groups/9/items/GROUPIT1"], "/Shared", Ct));
        Assert.Equal(ZoteroRefusedException.AlreadyHere, again.Code);

        group.AddAnnotation("GROUPIT1", "GROUPPDF", "GROUPAN2", "marked again");
        World.Calls.Clear();
        var outcome = Assert.Single(await ben.Items.UpdateAsync("/Shared/Group paper.md", null, Ct));

        Assert.Equal("updated: metadata unchanged, PDF unchanged, Reading circle's annotations 1 → 2", outcome.Line);
        var work = Work(await NoteAsync(anna, note));
        var block = Assert.Single(work.Blocks);
        Assert.Equal((2, ZoteroItems.OwnerPerson, "Reading circle"), (block.Annotations.Count, block.AddedBy, block.Heading));
        Assert.All(World.Calls, c => Assert.Equal(BenKey, c.ApiKey));
    }

    [Fact]
    public async Task Update_by_member_never_uses_home_key()
    {
        Anna();
        var bens = Ben();
        var (anna, ben) = await SharedAsync();
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        await ben.Items.AddAsync([Doi], "/Shared", Ct);
        bens.AddAnnotation("BENITEM1", "BENPDF01", "BENANN02", "Positional encoding", null, "6");
        World.Library(AnnaKey, "users/101").Set("ANNAITM1", "abstractNote", "Anna's change, not Ben's to bring.");
        World.Calls.Clear();

        var outcome = Assert.Single(await ben.Items.UpdateAsync(Shared, null, Ct));

        Assert.Equal("updated: your annotations 1 → 2", outcome.Line);
        Assert.NotEmpty(World.Calls);
        Assert.All(World.Calls, c => Assert.Equal(BenKey, c.ApiKey));
        var note = await NoteAsync(anna, Paper);
        Assert.Contains("Positional encoding", note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain("Anna's change", note.Content, StringComparison.Ordinal);
        var state = await ben.Items.StateAsync(Shared, Ct);
        Assert.Equal((anna.Client.User.Display, false), (state.Home, state.MayUpdateHome));
        Assert.Equal([(false, false), (true, true)], state.Blocks.Select(b => (b.Mine, b.MayUpdate)));
    }

    [Fact]
    public async Task Member_without_access_gets_no_access()
    {
        Anna();
        World.Account(CarolKey, 303, "carol");
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);
        var carolClient = await RestClient.NewAsync(app.PublicApi, "Own");
        await anna.Client.ShareWithAsync(carolClient, "Shared", MemberRole.Write);
        var carol = await PersonAsync(carolClient, CarolKey);
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        World.Calls.Clear();

        var outcome = Assert.Single(await carol.Items.UpdateAsync(Shared, null, Ct));

        Assert.Equal((ZoteroRefusedException.NoAccess, "Only people with access to this work in their Zotero library can update it."), (outcome.Code, outcome.Refusal));
        Assert.All(World.Calls, c => Assert.Equal(CarolKey, c.ApiKey));
        var state = await carol.Items.StateAsync(Shared, Ct);
        Assert.False(state.MayUpdateHome);
        Assert.All(state.Blocks, b => Assert.False(b.MayUpdate));

        // Without a connection she is told to connect.
        var unconnected = await RestClient.NewAsync(app.PublicApi, "Own");
        await anna.Client.ShareWithAsync(unconnected, "Shared", MemberRole.Write);
        var dave = await PersonAsync(unconnected, null);
        var refused = await Assert.ThrowsAsync<ZoteroRefusedException>(() => dave.Items.UpdateAsync(Shared, null, Ct));
        Assert.Equal((ZoteroRefusedException.NotConnected, "Connect your Zotero library first: Settings › Data sources › Zotero."), (refused.Code, refused.Message));
    }

    [Fact]
    public async Task Reader_cannot_add()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync(MemberRole.Read);
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        World.Calls.Clear();

        var refused = await Assert.ThrowsAsync<ZoteroRefusedException>(() => ben.Items.AddAsync([Doi], "/Shared", Ct));
        Assert.Equal(ZoteroRefusedException.ReadOnly, refused.Code);
        Assert.Equal(ZoteroRefusedException.ReadOnly, (await Assert.ThrowsAsync<ZoteroRefusedException>(() => ben.Items.UpdateAsync(Shared, null, Ct))).Code);
        Assert.Empty(World.Calls);
        Assert.Single(Work(await NoteAsync(anna, Paper)).Blocks);
    }

    [Fact]
    public async Task Home_passes_when_home_leaves()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        Assert.Null(Assert.Single(await ben.Items.AddAsync([Doi], "/Shared", Ct)).Refusal);
        Assert.Null(Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Refusal);
        Assert.Equal(BensPdf, await PdfBytesAsync(anna, Paper));
        Assert.Equal(0, Work(await NoteAsync(anna, Paper)).Home);

        var vaultId = await anna.Client.VaultIdAsync();
        await Share.SetStatusAsync(app.Database, await Share.MembershipOfAsync(app.Database, ben.Client, vaultId), MembershipStatus.Left);
        Assert.True((await anna.Items.StateAsync(Paper, Ct)).MayUpdateHome);

        var outcome = Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct));

        // Hers alone again: her private annotation, kept out of the source while Ben was there, comes back.
        Assert.Equal("updated: metadata, PDF updated, your annotations 1 → 2", outcome.Line);
        var work = Work(await NoteAsync(anna, Paper));
        Assert.Equal((1, "users/101"), (work.Home, work.HomeItem.Library));
        Assert.True(work.Blocks[0].Frozen);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
    }

    [Fact]
    public async Task Leaver_block_frozen_and_kept()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        await ben.Items.AddAsync([Doi], "/Shared", Ct);
        await Share.SetStatusAsync(app.Database, await Share.MembershipOfAsync(app.Database, ben.Client, await anna.Client.VaultIdAsync()), MembershipStatus.Left);
        World.Library(BenKey, "users/202").AddAnnotation("BENITEM1", "BENPDF01", "BENANN02", "never comes");

        await anna.Items.UpdateAsync(Paper, null, Ct);

        var note = await NoteAsync(anna, Paper);
        var block = Work(note).Blocks[1];
        Assert.True(block.Frozen);
        Assert.Single(block.Annotations);
        Assert.Contains("Multi-head attention", note.Content, StringComparison.Ordinal);
        Assert.DoesNotContain("never comes", note.Content, StringComparison.Ordinal);
        var state = await anna.Items.StateAsync(Paper, Ct);
        Assert.Equal([(false, true), (true, false)], state.Blocks.Select(b => (b.Frozen, b.MayUpdate)));
    }

    /// <summary>A block is named by its library item, never by its place: one that went meanwhile can't make a removal
    /// take another person's.</summary>
    [Fact]
    public async Task Remove_names_the_block_by_its_library_item()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        await ben.Items.AddAsync([Doi], "/Shared", Ct);
        // The owner's bar showed Ben's block second; Ben removes his own meanwhile.
        var shown = await anna.Items.StateAsync(Paper, Ct);
        Assert.Equal([("users/101", "ANNAITM1"), ("users/202", "BENITEM1")], shown.Blocks.Select(b => (b.Library, b.Key)));
        await ben.Items.RemoveBlockAsync(Shared, "users/202", "BENITEM1", Ct);

        var gone = await Assert.ThrowsAsync<ZoteroRefusedException>(() => anna.Items.RemoveBlockAsync(Paper, shown.Blocks[1].Library, shown.Blocks[1].Key, Ct));
        Assert.Equal(ZoteroRefusedException.NotItem, gone.Code);
        // Her own block is there still.
        Assert.Equal(["users/101"], Work(await NoteAsync(anna, Paper)).Blocks.Select(b => b.Library));
    }

    [Fact]
    public async Task Remove_own_block_needs_write_any_block_maintain()
    {
        Anna();
        Ben();
        var (anna, ben) = await SharedAsync();
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        await ben.Items.AddAsync([Doi], "/Shared", Ct);

        var refused = await Assert.ThrowsAsync<ZoteroRefusedException>(() => ben.Items.RemoveBlockAsync(Shared, "users/101", "ANNAITM1", Ct));
        Assert.Equal((ZoteroRefusedException.ReadOnly, "Only maintainers remove another person's annotations."), (refused.Code, refused.Message));
        await ben.Items.RemoveBlockAsync(Shared, "users/202", "BENITEM1", Ct);
        var work = Work(await NoteAsync(anna, Paper));
        Assert.Equal(["users/101"], work.Blocks.Select(b => b.Library));
        Assert.DoesNotContain("Multi-head attention", (await NoteAsync(anna, Paper)).Content, StringComparison.Ordinal);

        // The owner maintains: she removes his block, and then her own; the note stays, frozen, with her metadata and PDF.
        await ben.Items.AddAsync([Doi], "/Shared", Ct);
        await anna.Items.RemoveBlockAsync(Paper, "users/202", "BENITEM1", Ct);
        await anna.Items.RemoveBlockAsync(Paper, "users/101", "ANNAITM1", Ct);
        var frozen = await NoteAsync(anna, Paper);
        Assert.Empty(Work(frozen).Blocks);
        Assert.Equal(-1, Work(frozen).Home);
        Assert.Contains("# " + Title, frozen.Content, StringComparison.Ordinal);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
        Assert.Null((await anna.Items.StateAsync(Paper, Ct)).Home);

        // Someone adds the work again and becomes its home.
        var back = Assert.Single(await ben.Items.AddAsync([Doi], "/Shared", Ct));
        Assert.Null(back.Refusal);
        var homed = Work(await NoteAsync(anna, Paper));
        Assert.Equal((0, "users/202"), (homed.Home, homed.HomeItem.Library));
        Assert.Equal(BensPdf, await PdfBytesAsync(anna, Paper));
    }

    [Fact]
    public async Task Identity_fixed_on_update_new_doi_in_frontmatter()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("NODOI001", "A paper without a DOI");
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);
        var added = Assert.Single(await anna.Items.AddAsync(["NODOI001"], "/Papers", Ct));
        Assert.Equal("zotero:item:users/101/NODOI001", (await NoteAsync(anna, added.Path!)).Source!.Item);

        library.Set("NODOI001", "DOI", "10.1234/Found.Later");
        var outcome = Assert.Single(await anna.Items.UpdateAsync(added.Path, null, Ct));

        Assert.Equal("updated: metadata, no PDF, your annotations 0 → 0", outcome.Line);
        var note = await NoteAsync(anna, added.Path!);
        Assert.Equal("zotero:item:users/101/NODOI001", note.Source!.Item);
        Assert.Equal("zotero:item:users/101/NODOI001", Work(note).Identity);
        Assert.Contains("doi: \"10.1234/found.later\"", note.Content, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Deleted_item_update_says_no_longer_in_library()
    {
        Anna();
        var bens = Ben();
        var (anna, ben) = await SharedAsync();
        await anna.Items.AddAsync([Doi], "/Papers", Ct);
        await ben.Items.AddAsync([Doi], "/Shared", Ct);
        var before = await NoteAsync(anna, Paper);
        bens.Items.Remove("BENITEM1");

        var outcome = Assert.Single(await ben.Items.UpdateAsync(Shared, null, Ct));

        Assert.Equal((ZoteroRefusedException.NotInLibrary, ZoteroRefusedException.NoLongerSentence), (outcome.Code, outcome.Refusal));
        Assert.StartsWith("No longer in your Zotero library", outcome.Refusal, StringComparison.Ordinal);
        var note = await NoteAsync(anna, Paper);
        Assert.Equal(before.Content, note.Content);
        Assert.True(Work(note).Blocks[1].Gone);
        Assert.Single(Work(note).Blocks[1].Annotations);
    }

    [Fact]
    public async Task Pdf_over_cap_left_out_with_line()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("BIGPDF01", "A large scan");
        var big = new byte[AttachmentFormat.MaxBytes + 1];
        "%PDF-1.7\n"u8.CopyTo(big);
        library.AddPdf("BIGPDF01", "BIGFILE1", big);
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);

        var outcome = Assert.Single(await anna.Items.AddAsync(["BIGPDF01"], "/Papers", Ct));

        Assert.Equal("added: PDF left out: larger than 15 MB, your annotations 0", outcome.Line);
        var note = await NoteAsync(anna, outcome.Path!);
        Assert.Contains("- PDF left out: larger than 15 MB. [Open in Zotero ↗](https://www.zotero.org/anna/items/BIGPDF01)", note.Content, StringComparison.Ordinal);
        Assert.Null(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(note.Path), Ct));
        Assert.Null(Work(note).PdfPath);
    }

    [Fact]
    public async Task No_file_line()
    {
        Anna();
        World.NoFile.Add("ANNAPDF1");
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);

        Assert.Equal("added: no PDF in Zotero's storage, your annotations 2", Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Line);
        Assert.Contains("- No PDF in Zotero's storage\n", (await NoteAsync(anna, Paper)).Content, StringComparison.Ordinal);
        Assert.Null(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(Paper)), Ct));

        // An update fetches it once it is there.
        World.NoFile.Clear();
        Assert.Equal("updated: metadata unchanged, PDF added, your annotations 2 → 2", Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct)).Line);
        Assert.Contains(PdfLink(Paper), (await NoteAsync(anna, Paper)).Content, StringComparison.Ordinal);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
    }

    [Fact]
    public async Task Outage_leaves_nothing_half_written()
    {
        Anna();
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);
        World.DownFor = path => path.EndsWith("/file", StringComparison.Ordinal);

        var outcome = Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct));

        Assert.Equal("Zotero answered 503.", outcome.Refusal);
        Assert.Null(outcome.Path);
        Assert.Null(await anna.Store.GetForUpkeepAsync(P(Paper), Ct));
        Assert.Null(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(Paper)), Ct));

        // Zotero asking us to wait: nothing is asked or written.
        World.DownFor = null;
        World.Busy = TimeSpan.FromSeconds(30);
        var busy = await Assert.ThrowsAsync<ZoteroUnavailableException>(() => anna.Items.AddAsync(["ANNAITM1", "OTHERKEY"], "/Papers", Ct));
        Assert.Equal(TimeSpan.FromSeconds(30), busy.RetryAfter);
        Assert.Null(await anna.Store.GetForUpkeepAsync(P(Paper), Ct));
    }

    [Fact]
    public async Task Switched_off_refuses_add_update_reads_stay()
    {
        Anna();
        var client = await RestClient.NewAsync(app.PublicApi, "Papers");
        var on = await PersonAsync(client, AnnaKey);
        await on.Items.AddAsync([Doi], "/Papers", Ct);
        var off = await PersonAsync(client, null, enabled: false);

        foreach (var call in new Func<Task>[]
                 {
                     () => off.Items.AddAsync(["ANNAITM1"], "/Papers", Ct), () => off.Items.UpdateAsync(Paper, null, Ct), () => off.Items.RemoveBlockAsync(Paper, "users/101", "ANNAITM1", Ct),
                     () => off.Items.SearchAsync("Attention", null, null, false, null, Ct),
                 })
        {
            var refused = await Assert.ThrowsAsync<ZoteroRefusedException>(call);
            Assert.Equal((ZoteroRefusedException.SwitchedOff, "Zotero is switched off on this server; its items stay readable but can't be added or updated."), (refused.Code, refused.Message));
        }

        var state = await off.Items.StateAsync(Paper, Ct);
        Assert.Equal((client.User.Display, false), (state.Home, state.MayUpdateHome));
        Assert.Equal(ZoteroPaths.PdfFor(P(Paper)).Value, state.Pdf);
        Assert.Contains("Scaled dot-product attention", (await NoteAsync(off, Paper)).Content, StringComparison.Ordinal);
        Assert.Empty(World.Calls);
    }

    [Fact]
    public async Task Group_block_stays_updatable_when_its_adder_leaves()
    {
        World.Account(AnnaKey, 101, "anna", false, (9, "Reading circle"));
        Ben((9, "Reading circle"));
        var group = World.Library(BenKey, "groups/9");
        group.Add("GROUPIT1", "Group paper", date: "2020");
        group.AddAnnotation("GROUPIT1", "GROUPIT1", "GROUPAN1", "marked by the circle");
        var (anna, ben) = await SharedAsync();
        Assert.Null(Assert.Single(await ben.Items.AddAsync(["groups/9/GROUPIT1"], "/Shared", Ct)).Refusal);
        const string note = "/Papers/Group paper.md";
        await Share.SetStatusAsync(app.Database, await Share.MembershipOfAsync(app.Database, ben.Client, await anna.Client.VaultIdAsync()), MembershipStatus.Left);
        group.AddAnnotation("GROUPIT1", "GROUPIT1", "GROUPAN2", "marked after he left");

        // A group's block is the group's, not his: any member whose key reaches the group updates it.
        var state = await anna.Items.StateAsync(note, Ct);
        Assert.Equal([(false, true)], state.Blocks.Select(b => (b.Frozen, b.MayUpdate)));
        Assert.True(state.MayUpdateHome);
        var outcome = Assert.Single(await anna.Items.UpdateAsync(note, null, Ct));

        Assert.Equal("updated: metadata unchanged, no PDF, Reading circle's annotations 1 → 2", outcome.Line);
        var block = Assert.Single(Work(await NoteAsync(anna, note)).Blocks);
        Assert.Equal((false, 2), (block.Frozen, block.Annotations.Count));
    }

    [Fact]
    public async Task Linked_file_pdf_gets_the_no_storage_line()
    {
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("LINKED01", "A paper on her disk");
        library.AddPdf("LINKED01", "LINKPDF1", AnnasPdf, linkMode: "linked_file");
        var anna = await PersonAsync(await RestClient.NewAsync(app.PublicApi, "Papers"), AnnaKey);

        var outcome = Assert.Single(await anna.Items.AddAsync(["LINKED01"], "/Papers", Ct));

        Assert.Equal("added: no PDF in Zotero's storage, your annotations 0", outcome.Line);
        Assert.Contains("- No PDF in Zotero's storage\n", (await NoteAsync(anna, outcome.Path!)).Content, StringComparison.Ordinal);
        Assert.Null(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(outcome.Path!)), Ct));
        Assert.DoesNotContain(World.Calls, c => c.Path.EndsWith("/file", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Storage_full_keeps_the_stored_pdf()
    {
        var quota = app.PublicApi.Services.GetRequiredService<StorageQuota>();
        var library = Anna();
        var client = await RestClient.NewAsync(app.PublicApi, "Papers");
        var anna = await PersonAsync(client, AnnaKey, quota: quota);
        Assert.Null(Assert.Single(await anna.Items.AddAsync([Doi], "/Papers", Ct)).Refusal);
        var blobs = app.Database.GetCollection<BlobDocument>("blobs");
        var vaultId = await client.VaultIdAsync();
        var before = await blobs.CountDocumentsAsync(b => b.Vault == vaultId, cancellationToken: Ct);
        var used = (await quota.FigureAsync(client.User.Id, Ct)).Used;
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == client.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + 50_000), cancellationToken: Ct);
        quota.OverrideSeen();
        await quota.FigureAsync(client.User.Id, Ct);

        // A new PDF in Zotero larger than the space left: the one stored stays, and its link.
        var larger = new byte[200_000];
        "%PDF-1.7\n"u8.CopyTo(larger);
        library.ReplaceFile("ANNAITM1", "ANNAPDF1", larger);
        library.Set("ANNAITM1", "abstractNote", "Transformers.");
        var outcome = Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct));

        Assert.Equal((Paper, (string?)null), (outcome.Path, outcome.Refusal));
        Assert.Equal("updated: metadata, PDF unchanged: this vault is out of space, your annotations 2 → 2", outcome.Line);
        var note = await NoteAsync(anna, Paper);
        Assert.Contains("Transformers.", note.Content, StringComparison.Ordinal);
        Assert.Contains(PdfLink(Paper), note.Content, StringComparison.Ordinal);
        Assert.NotNull(Work(note).PdfPath);
        Assert.Equal(AnnasPdf, await PdfBytesAsync(anna, Paper));
        Assert.Equal(before, await blobs.CountDocumentsAsync(b => b.Vault == vaultId, cancellationToken: Ct));

        // Asked again, the new PDF is still wanted: what was kept isn't taken for it.
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == client.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + 1_000_000), cancellationToken: Ct);
        quota.OverrideSeen();
        await quota.FigureAsync(client.User.Id, Ct);
        Assert.Equal("updated: metadata unchanged, PDF updated, your annotations 2 → 2", Assert.Single(await anna.Items.UpdateAsync(Paper, null, Ct)).Line);
        Assert.Equal(larger, await PdfBytesAsync(anna, Paper));
    }

    [Fact]
    public async Task Storage_full_leaves_a_new_pdf_out()
    {
        var quota = app.PublicApi.Services.GetRequiredService<StorageQuota>();
        var library = World.Account(AnnaKey, 101, "anna");
        library.Add("BIGSCAN1", "A large scan");
        var larger = new byte[200_000];
        "%PDF-1.7\n"u8.CopyTo(larger);
        library.AddPdf("BIGSCAN1", "BIGSCANF", larger);
        var client = await RestClient.NewAsync(app.PublicApi, "Papers");
        var anna = await PersonAsync(client, AnnaKey, quota: quota);
        var used = (await quota.FigureAsync(client.User.Id, Ct)).Used;
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == client.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + 50_000), cancellationToken: Ct);
        quota.OverrideSeen();
        await quota.FigureAsync(client.User.Id, Ct);

        var outcome = Assert.Single(await anna.Items.AddAsync(["BIGSCAN1"], "/Papers", Ct));

        Assert.Equal("added: PDF left out: this vault is out of space, your annotations 0", outcome.Line);
        var note = await NoteAsync(anna, outcome.Path!);
        Assert.Contains("- PDF left out: this vault is out of space", note.Content, StringComparison.Ordinal);
        Assert.Null(await anna.Store.GetAttachmentAsync(ZoteroPaths.PdfFor(note.Path), Ct));
    }
}
