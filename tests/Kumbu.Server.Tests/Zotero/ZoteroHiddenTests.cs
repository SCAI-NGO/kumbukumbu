// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using Kumbu.Core.Attachments;
using Kumbu.Core.Paths;
using Kumbu.Core.Zotero;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Dav;
using Kumbu.Server.Vaults;
using Kumbu.Server.Zotero;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>Zotero items and their PDFs are external to clients that can't keep a file read-only (Zotero items design
/// §7.3, ADR 0190): an API key on the REST API, Obsidian's devices among them, and a WebDAV share see neither the note
/// nor its PDF beside it and write neither; a session sees both, and an agent on MCP reads the PDF with <c>pdf</c>.</summary>
[Collection("app")]
public sealed class ZoteroHiddenTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string AnnaKey = "AnnaKeyAnnaKeyAnnaKey001";

    private const string Doi = "10.48550/arXiv.1706.03762";

    private const string Title = "Attention Is All You Need";

    private const string Note = "/Papers/" + Title + ".md";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private readonly FakeZoteroWorld _world = new();

    private WebApplicationFactory<Program>? _api;

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
    }

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(services =>
    {
        services.RemoveAll<IPdfSidecar>();
        services.AddSingleton<IPdfSidecar>(new FakePdfSidecar());
        services.RemoveAll<IZotero>();
        services.AddSingleton<IZotero>(_world);
    }));

    /// <summary>A user with her vault Papers, the paper in it as a Zotero item with its PDF, and a note of her own.</summary>
    private async Task<RestClient> NewAsync()
    {
        var library = _world.Account(AnnaKey, 101, "anna");
        library.Add("ANNAITM1", Title, doi: Doi, date: "2017");
        library.AddPdf("ANNAITM1", "ANNAPDF1", PdfJobTests.Pdf("Anna's copy"));
        var user = await RestClient.NewAsync(Api, "Papers");
        using (var connected = await user.SendAsync(HttpMethod.Put, "/api/account/zotero", new { key = AnnaKey })) Assert.Equal(HttpStatusCode.OK, connected.StatusCode);
        using var added = await user.SendAsync(HttpMethod.Post, "/api/zotero/items", new { inputs = new[] { Doi }, folder = "/Papers" });
        Assert.Equal(HttpStatusCode.OK, added.StatusCode);
        Assert.Equal(Note, (await RestClient.JsonAsync(added)).AsArray().Single()!["path"]!.GetValue<string>());
        using var own = await user.SendAsync(HttpMethod.Put, "/api/notes/Papers/mine.md", new { content = "My own note.\n" });
        Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        return user;
    }

    private EncryptedNoteStore Store(RestClient user) =>
        new(Api.Services.GetRequiredService<VaultCatalog>(), new UserCredential(user.User.Id, user.UserKey));

    private static string PdfRelative => ZoteroPaths.PdfFor(P(Note)).Value["/Papers/".Length..];

    private async Task<byte[]> StoredPdfAsync(RestClient user)
    {
        var store = Store(user);
        var pdf = (await store.GetAttachmentAsync(ZoteroPaths.PdfFor(P(Note)), Ct))!;
        return (await StoreAttachments.ReadBytesAsync(store, pdf.Path, pdf.Current, Ct))!;
    }

    [Fact]
    public async Task Api_key_lists_leave_out_note_and_pdf()
    {
        var user = await NewAsync();
        var key = await user.KeyAsync("Obsidian", KeyRight.Maintain, ApiKeyKind.Device);

        using var versions = await user.GetAsync("/api/vaults/Papers/versions?attachments=1", bearer: key);
        Assert.Equal(HttpStatusCode.OK, versions.StatusCode);
        var listed = await versions.Content.ReadAsStringAsync(Ct);
        Assert.Contains("mine.md", listed, StringComparison.Ordinal);
        Assert.DoesNotContain(Title, listed, StringComparison.Ordinal);
        Assert.DoesNotContain(".zotero", listed, StringComparison.Ordinal);

        using var tree = await user.GetAsync("/api/vaults/Papers/tree", bearer: key);
        var text = await tree.Content.ReadAsStringAsync(Ct);
        Assert.DoesNotContain(Title, text, StringComparison.Ordinal);
        Assert.DoesNotContain(".zotero", text, StringComparison.Ordinal);

        using (var note = await user.GetAsync("/api/notes" + Uri.EscapeDataString(Note).Replace("%2F", "/"), bearer: key)) Assert.Equal(HttpStatusCode.NotFound, note.StatusCode);
        using (var read = await user.GetAsync(user.Url(PdfRelative, "files"), bearer: key)) Assert.Equal(HttpStatusCode.NotFound, read.StatusCode);
        using (var put = await user.PutFileAsync(PdfRelative, PdfJobTests.Pdf("mine"), bearer: key)) Assert.False(put.IsSuccessStatusCode);
        Assert.Equal(PdfJobTests.Pdf("Anna's copy"), await StoredPdfAsync(user));
    }

    [Fact]
    public async Task Dav_propfind_leaves_out_pdf_and_put_refused()
    {
        var user = await NewAsync();
        var dav = await DavClient.NewAsync(Api, owner: user, vaults: new Dictionary<string, string> { ["Papers"] = "write" });

        var hrefs = DavAssert.Hrefs(await DavAssert.MultistatusAsync(await dav.PropfindAsync("/dav/Papers/", depth: "1")));
        Assert.Contains(hrefs, h => h.EndsWith("/mine.md", StringComparison.Ordinal));
        Assert.DoesNotContain(hrefs, h => h.Contains("Attention", StringComparison.Ordinal) || h.Contains(".zotero", StringComparison.Ordinal));
        using (var get = await dav.SendAsync(HttpMethod.Get, "/dav/Papers/" + string.Join('/', PdfRelative.Split('/').Select(Uri.EscapeDataString)))) Assert.Equal(HttpStatusCode.NotFound, get.StatusCode);
        using (var put = await dav.SendAsync(HttpMethod.Put, "/dav/Papers/" + string.Join('/', PdfRelative.Split('/').Select(Uri.EscapeDataString)), new ByteArrayContent(PdfJobTests.Pdf("mine"))))
        {
            Assert.False(put.IsSuccessStatusCode);
        }

        Assert.Equal(PdfJobTests.Pdf("Anna's copy"), await StoredPdfAsync(user));
    }

    [Fact]
    public async Task Session_sees_both()
    {
        var user = await NewAsync();

        using var versions = await user.GetAsync("/api/vaults/Papers/versions?attachments=1");
        var listed = await versions.Content.ReadAsStringAsync(Ct);
        Assert.Contains(Title, listed, StringComparison.Ordinal);
        Assert.Contains(".zotero", listed, StringComparison.Ordinal);
        using var read = await user.GetAsync(user.Url(PdfRelative, "files"));
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.Equal(PdfJobTests.Pdf("Anna's copy"), await read.Content.ReadAsByteArrayAsync(Ct));
    }

    [Fact]
    public async Task Mcp_agent_reads_pdf_with_pdf_command()
    {
        var user = await NewAsync();
        var key = await user.KeyAsync("Claude", KeyRight.Write);

        var (isError, text) = await user.ShAsync($"pdf \"{ZoteroPaths.PdfFor(P(Note)).Value}\" 1", key);

        Assert.False(isError, text);
        Assert.Contains("Page 1 of 3", text, StringComparison.Ordinal);
    }
}
