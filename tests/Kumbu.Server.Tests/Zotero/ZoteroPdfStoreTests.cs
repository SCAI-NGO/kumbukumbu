// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>A Zotero item's PDF (Zotero items design §3.3) lies beside its note, in <c>{note folder}/.zotero/{note name}/</c>,
/// written by the source alone: nobody replaces, moves or trashes it on its own, and it goes wherever its note goes, in
/// the same changeset: a rename, a move, a copy to another vault, the trash and back. Its pages are indexed as any PDF's.
/// The mechanism is the one Wikipedia's pictures use (<c>SourceAttachmentsStoreTests</c>).</summary>
[Collection("app")]
public sealed class ZoteroPdfStoreTests(KumbuAppFactory app)
{
    private const string Vault = "A";

    private static readonly WriterRef Source = WriterRef.ForSource(NoteSources.Zotero);

    private static readonly WriterRef Session = WriterRef.ForOwner(WriterRef.Session, null);

    private static readonly DateTime At = DateTime.UtcNow;

    private static readonly byte[] Bytes = PdfJobTests.Pdf("a paper from Zotero");

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    /// <summary>The work's sealed source: one contributor's item, its PDF stored at <paramref name="pdf"/>.</summary>
    private static NoteSource Work(string pdf)
    {
        var data = new Dictionary<string, JsonElement> { ["title"] = JsonSerializer.SerializeToElement("Paper") };
        var item = new ZoteroItem("users/1", "ABCD2345", 7, data, []);
        var zotero = new ZoteroSource("zotero:item:users/1/ABCD2345", 0, [new ZoteroBlock("users/1", "ABCD2345", "Anna", "alice", 7, [], [], [], false)],
            item, pdf, null);
        return new NoteSource(NoteSources.Zotero, zotero.Identity, new Dictionary<string, SourceLanguage>(), "", new Dictionary<string, string>(), Zotero: zotero);
    }

    /// <summary>A user with her vaults A and B, her session's store and a shell on it.</summary>
    private async Task<(RestClient User, EncryptedNoteStore Store, Shell Shell)> NewAsync()
    {
        var user = await RestClient.NewAsync(app.PublicApi, Vault);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "B" });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var catalog = app.PublicApi.Services.GetRequiredService<VaultCatalog>();
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, catalog);
        var store = new EncryptedNoteStore(catalog, caller.Credential);
        return (user, store, new Shell(store, new NoteWriter(store, TimeProvider.System, caller), new NoteMover(store, TimeProvider.System, caller)));
    }

    /// <summary>The item's note at <paramref name="path"/> and its PDF, both written by the source in one batch.</summary>
    private static async Task WorkAsync(EncryptedNoteStore store, string path = "/A/Paper.md", byte[]? bytes = null)
    {
        bytes ??= Bytes;
        var note = P(path);
        var pdf = ZoteroPaths.PdfFor(note);
        var state = new AttachmentState("application/pdf", bytes.Length, 0, 0, VersionToken.Of(bytes), await store.PutBlobAsync(note.Vault!, bytes, Ct));
        var batch = new NoteBatch
        {
            Creates = { new StoredNote(note, "# Paper\n", 1, "Zotero", At, [], Ref: Source, Source: Work(pdf.Value)) },
            AttachmentCreates = { new StoredAttachment(pdf, state, 1, "Zotero", At, [], null, Source, SourceOf: note) },
        };
        Assert.Empty(await store.TryCommitAsync(batch, "Zotero", Source, At, Ct));
    }

    private static async Task<StoredAttachment> PdfAsync(EncryptedNoteStore store, string note) =>
        (await store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(note)), Ct)) ?? throw new InvalidOperationException($"No PDF of {note}");

    private static Task<IReadOnlyList<VaultPath>> CommitAsync(EncryptedNoteStore store, NoteBatch batch) =>
        store.TryCommitAsync(batch, "alice", Session, At, Ct);

    private static void AssertBelongs(VaultReadOnlyException refused, string note)
    {
        Assert.Equal(Refusals.SourceFile, refused.Code);
        Assert.Equal($"{ZoteroPaths.PdfFor(P(note)).Value} belongs to the Zotero item {note}; it moves with it.", refused.Message);
    }

    /// <summary>The PDF lies beside the note at <paramref name="note"/>, belongs to it and holds its bytes; nothing is
    /// left at <paramref name="gone"/>'s.</summary>
    private static async Task AssertCarriedAsync(EncryptedNoteStore store, string note, string? gone = null)
    {
        var pdf = await PdfAsync(store, note);
        Assert.Equal(P(note), pdf.SourceOf);
        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, pdf.Path, pdf.Current, Ct));
        Assert.Equal(NoteSources.Zotero, (await store.GetAsync(P(note), Ct))!.Source!.Type);
        if (gone is not null) Assert.Null(await store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(gone)), Ct));
    }

    [Fact]
    public void Pdf_lies_in_the_notes_zotero_folder()
    {
        Assert.Equal(P("/A/Reading/.zotero/On Computable Numbers/On Computable Numbers.pdf"), ZoteroPaths.PdfFor(P("/A/Reading/On Computable Numbers.md")));
        Assert.Equal(NoteSources.Zotero, SourceFolders.TypeOf(ZoteroPaths.PdfFor(P("/A/Paper.md"))));
    }

    [Fact]
    public async Task Pdf_write_by_owner_refused()
    {
        var (user, store, _) = await NewAsync();
        await WorkAsync(store);
        var pdf = await PdfAsync(store, "/A/Paper.md");

        var next = AttachmentWriter.Next(pdf, pdf.Current with { Size = 3, Version = VersionToken.Of("abc"u8) }, "alice", Session, At, null);
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentReplaces = { (pdf, next) } })), "/A/Paper.md");

        using var put = await user.PutFileAsync(".zotero/Paper/Paper.pdf", PdfJobTests.Pdf("mine"), pdf.Version);
        Assert.False(put.IsSuccessStatusCode);
        Assert.Equal(pdf.Version, (await PdfAsync(store, "/A/Paper.md")).Version);
    }

    [Fact]
    public async Task Pdf_move_alone_refused()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);
        var pdf = await PdfAsync(store, "/A/Paper.md");

        var moved = pdf with { Path = P("/A/Paper.pdf"), Revision = pdf.Revision + 1, SourceOf = null };
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentMoves = { (pdf, moved) }, IsMove = true })), "/A/Paper.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync($"mv \"{pdf.Path.Value}\" /A/Paper.pdf", Ct)), "/A/Paper.md");
        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync($"mv \"{pdf.Path.Value}\" \"/A/.zotero/Paper/Renamed.pdf\"", Ct)), "/A/Paper.md");
        Assert.NotNull(await store.GetAttachmentAsync(pdf.Path, Ct));
        Assert.Null(await store.GetAttachmentAsync(P("/A/Paper.pdf"), Ct));
    }

    [Fact]
    public async Task Pdf_trash_alone_refused()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);
        var pdf = await PdfAsync(store, "/A/Paper.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(
            () => CommitAsync(store, new NoteBatch { AttachmentTrashes = { pdf } })), "/A/Paper.md");

        AssertBelongs(await Assert.ThrowsAsync<VaultReadOnlyException>(() => shell.RunAsync($"rm \"{pdf.Path.Value}\"", Ct)), "/A/Paper.md");
        Assert.NotNull(await store.GetAttachmentAsync(pdf.Path, Ct));
    }

    [Fact]
    public async Task Note_move_carries_pdf_in_one_changeset()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);
        Assert.False((await shell.RunAsync("mkdir /A/Reading", Ct)).IsError);

        var moved = await shell.RunAsync("mv /A/Paper.md /A/Reading/", Ct);

        Assert.False(moved.IsError, moved.Output);
        await AssertCarriedAsync(store, "/A/Reading/Paper.md", gone: "/A/Paper.md");
        var note = await store.FindMoveAsync(P("/A/Paper.md"), Ct);
        var pdf = await store.FindMoveAsync(ZoteroPaths.PdfFor(P("/A/Paper.md")), Ct);
        Assert.Equal(ZoteroPaths.PdfFor(P("/A/Reading/Paper.md")), pdf!.To);
        Assert.Equal(note!.Changeset!.Id, pdf.Changeset!.Id);
    }

    /// <summary>The PDF keeps its name from the note: a renamed note's PDF is renamed with it, so it lies where
    /// <see cref="ZoteroPaths.PdfFor"/> says.</summary>
    [Fact]
    public async Task Note_rename_renames_pdf()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);

        var moved = await shell.RunAsync("mv /A/Paper.md \"/A/A Paper.md\"", Ct);

        Assert.False(moved.IsError, moved.Output);
        var pdf = await PdfAsync(store, "/A/A Paper.md");
        Assert.Equal(P("/A/.zotero/A Paper/A Paper.pdf"), pdf.Path);
        await AssertCarriedAsync(store, "/A/A Paper.md", gone: "/A/Paper.md");
        Assert.Empty(await store.ListAttachmentsUnderAsync(SourceFolders.For(P("/A/Paper.md"), NoteSources.Zotero), Ct));
    }

    [Fact]
    public async Task Note_copy_to_other_vault_carries_pdf()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);
        var original = await PdfAsync(store, "/A/Paper.md");

        var copied = await shell.RunAsync("cp /A/Paper.md /B/Paper.md", Ct);

        Assert.False(copied.IsError, copied.Output);
        Assert.Equal("zotero:item:users/1/ABCD2345", (await store.GetAsync(P("/B/Paper.md"), Ct))!.Source!.Item);
        var pdf = await PdfAsync(store, "/B/Paper.md");
        Assert.Equal(P("/B/Paper.md"), pdf.SourceOf);
        Assert.Equal(original.Version, pdf.Version);
        Assert.Equal(Bytes, await StoreAttachments.ReadBytesAsync(store, pdf.Path, pdf.Current, Ct));
        Assert.Equal([pdf.Path], (await store.ListAttachmentsUnderAsync(P("/B"), Ct)).Where(a => !FolderMarker.Is(a.Path)).Select(a => a.Path));
        await AssertCarriedAsync(store, "/A/Paper.md");
    }

    [Fact]
    public async Task Note_trash_and_restore_carry_pdf()
    {
        var (_, store, shell) = await NewAsync();
        await WorkAsync(store);

        var removed = await shell.RunAsync("rm /A/Paper.md", Ct);
        Assert.False(removed.IsError, removed.Output);
        Assert.Null(await store.GetAttachmentAsync(ZoteroPaths.PdfFor(P("/A/Paper.md")), Ct));
        Assert.Contains(await store.ListAttachmentTrashAsync(P("/A"), Ct), t => t.Attachment.Path == ZoteroPaths.PdfFor(P("/A/Paper.md")));

        var restored = await shell.RunAsync("restore /A/Paper.md", Ct);
        Assert.False(restored.IsError, restored.Output);
        await AssertCarriedAsync(store, "/A/Paper.md");
        Assert.Empty(await store.ListAttachmentTrashAsync(P("/A"), Ct));
    }

    /// <summary>A Wikipedia picture keeps its own sentence: the refusal speaks of the file the source of its folder keeps.</summary>
    [Fact]
    public async Task Picture_keeps_its_sentence()
    {
        var (_, store, _) = await NewAsync();
        var note = P("/A/Schiller.md");
        var picture = SourceFolders.For(note, NoteSources.Wikipedia).Child("Schiller.jpg");
        var wikipedia = WriterRef.ForSource(NoteSources.Wikipedia);
        var source = new NoteSource(NoteSources.Wikipedia, "Q8", new Dictionary<string, SourceLanguage>(), "de", new Dictionary<string, string>());
        var state = new AttachmentState("image/jpeg", Bytes.Length, 1, 1, VersionToken.Of(Bytes), await store.PutBlobAsync(Vault, Bytes, Ct));
        Assert.Empty(await store.TryCommitAsync(new NoteBatch
        {
            Creates = { new StoredNote(note, "Schiller\n", 1, "Wikipedia", At, [], Ref: wikipedia, Source: source) },
            AttachmentCreates = { new StoredAttachment(picture, state, 1, "Wikipedia", At, [], null, wikipedia, SourceOf: note) },
        }, "Wikipedia", wikipedia, At, Ct));

        var refused = await Assert.ThrowsAsync<VaultReadOnlyException>(
            async () => await CommitAsync(store, new NoteBatch { AttachmentTrashes = { (await store.GetAttachmentAsync(picture, Ct))! } }));

        Assert.Equal(Refusals.SourceText, refused.Code);
        Assert.Equal("This picture belongs to /A/Schiller.md: it moves and goes with its note.", refused.Message);
    }

    /// <summary>The PDF's pages are found by meaning, as any PDF's are (spec §3.3); with the real model only.</summary>
    [Fact]
    public async Task Pdf_pages_indexed()
    {
        Assert.SkipUnless(ModelDir() is not null, "KUMBU_MODEL_DIR with the model not set");
        const string Page = "Cowslips, poppies and cornflowers bloom along the meadow path in early summer, and bees visit the oxeye daisies.";
        var sidecar = new FakePdfSidecar { Analysis = _ => FakePdfSidecar.Canned(2, n => n == 1 ? Page : "filler page of plain words") };
        await using var host = RealHost(PdfJobTests.Host(app, sidecar));
        var model = Assert.IsType<OnnxEmbedder>(host.Services.GetRequiredService<IEmbeddingDriver>());
        await model.WhenReadyAsync(Ct).WaitAsync(TimeSpan.FromMinutes(2), Ct);
        var user = await RestClient.NewAsync(host, Vault);
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        // As the server's own writes do: the store queues the PDF's analysis and tells the index.
        var store = new EncryptedNoteStore(catalog, new UserCredential(user.User.Id, user.UserKey),
            host.Services.GetRequiredService<SearchIndex>(), pdf: host.Services.GetRequiredService<PdfAnalysisRunner>());
        await WorkAsync(store);
        var vault = await PdfJobTests.VaultAsync(host, user);
        var pdf = ZoteroPaths.PdfFor(P("/A/Paper.md"));
        var until = DateTime.UtcNow.AddMinutes(3);
        while ((catalog.Current(vault.Id) ?? vault).Embeddings.GetValueOrDefault(pdf) is null)
        {
            Assert.True(DateTime.UtcNow < until, $"Timed out waiting until {pdf.Value} is embedded");
            await Task.Delay(100, Ct);
        }

        var (isError, output) = await user.ShAsync("semsearch --meaning which wild plants blossom beside the field track /A", await user.KeyAsync("search", KeyRight.Write));

        Assert.False(isError, output);
        Assert.StartsWith($"1. {pdf.Value} p1  score ", output);
    }

    /// <summary>The model, where it has been downloaded; null otherwise.</summary>
    private static string? ModelDir() =>
        Environment.GetEnvironmentVariable("KUMBU_MODEL_DIR") is { Length: > 0 } dir && File.Exists(Path.Combine(dir, ModelFiles.Default, ModelFiles.Model)) ? dir : null;

    /// <summary><paramref name="host"/> with the real model embedding, from <c>KUMBU_MODEL_DIR</c>.</summary>
    private static WebApplicationFactory<Program> RealHost(WebApplicationFactory<Program> host) => host.WithWebHostBuilder(b =>
    {
        b.UseSetting("Kumbu:Search:Enabled", "true");
        b.UseSetting("Kumbu:Search:ModelPath", ModelDir()!);
        b.ConfigureServices(services =>
        {
            services.RemoveAll<IEmbeddingDriver>();
            services.AddSingleton<IEmbeddingDriver>(sp => sp.GetRequiredService<OnnxEmbedder>());
            // The files are verified, never fetched.
            services.AddHttpClient(nameof(OnnxEmbedder)).ConfigurePrimaryHttpMessageHandler(() => new NoDownload());
        });
    });
}
