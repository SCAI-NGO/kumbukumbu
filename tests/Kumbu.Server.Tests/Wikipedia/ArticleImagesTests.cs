// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Attachments;
using Kumbu.Core.Curl;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Proposals;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Attachments.ImageMetadataTests;

namespace Kumbu.Server.Tests.Wikipedia;

/// <summary>An article's free pictures come with it (external note images design §3, §5, §6): adding and updating select
/// its Commons images, ask Commons, fetch, check and strip the thumbnails, and write the note and its pictures in one
/// batch; a picture that fails, doesn't fit or isn't what Commons said stays a link, and the article comes.</summary>
[Collection("app")]
public sealed class ArticleImagesTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Vault = "Wikipedia";

    private const string Note = "/Wikipedia/Friedrich Schiller.md";

    private const string Folder = "/Wikipedia/.wikipedia/Friedrich Schiller";

    private static readonly WriterRef Source = WriterRef.ForSource(NoteSources.Wikipedia);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    private sealed record Env(WikipediaArticles Articles, EncryptedNoteStore Store, FakeWikipediaWorld World, RestClient User, FakeTimeProvider Time, RequestCaller Caller);

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private WikipediaLanguagesSetting Setting => new(app.Database);

    /// <summary>A user with an ordinary vault for the articles, German only, and the articles as her session.</summary>
    private async Task<Env> NewAsync(FakeWikipediaWorld world, StorageQuota? quota = null)
    {
        var user = await RestClient.NewAsync(app.PublicApi, "Arbeit");
        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = Vault });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        await Setting.SetAsync(user.User.Id, ["de"], Ct);
        var caller = RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, Catalog);
        return Make(user, caller, world, new FakeTimeProvider(DateTimeOffset.Parse("2037-03-02T10:00:00Z")), quota: quota);
    }

    private Env Make(RestClient user, RequestCaller caller, FakeWikipediaWorld world, FakeTimeProvider time, FetchLimits? limits = null, StorageQuota? quota = null)
    {
        var services = app.PublicApi.Services;
        var options = services.GetRequiredService<IOptions<KumbuOptions>>();
        var client = new WikipediaClient(new FakeWikipediaFactory(world), options, time, NullLogger<WikipediaClient>.Instance);
        var store = new EncryptedNoteStore(Catalog, caller.Credential, null, null, null, null, quota);
        var articles = new WikipediaArticles(
            client, store, Setting, new VaultLanguages(app.Database, Setting), limits ?? new FetchLimits(options, time), new FetchLimits(options, time), caller, time,
            new MemoryCache(new MemoryCacheOptions()), services.GetRequiredService<Kumbu.Server.Proposals.Proposals>(), quota);
        return new Env(articles, store, world, user, time, caller);
    }

    // ----- Articles and pictures

    private static string Figure(string file, string caption) =>
        $"""<figure typeof="mw:File/Thumb"><a href="./File:{file}"><img resource="./File:{file}" src="//upload.wikimedia.org/wikipedia/commons/thumb/a/ab/{file}/250px-{file}" alt=""></a><figcaption>{caption}</figcaption></figure>""";

    private static string Article(string text, params IEnumerable<string> figures) =>
        $"<!DOCTYPE html><html><head><title>x</title></head><body><section><p>{text}</p>{string.Join("", figures)}</section></body></html>";

    /// <summary>A JPEG of 40 by 20 with a camera's Exif and GPS data; <paramref name="seed"/> makes its bytes its own.</summary>
    private static byte[] Jpeg(int seed = 0) => [.. JpegWithGps(1), (byte)seed];

    /// <summary>A JPEG of 40 by 20 whose scan takes <paramref name="bytes"/> bytes.</summary>
    private static byte[] BigJpeg(int bytes, byte fill) =>
    [
        0xFF, 0xD8, .. Segment(0xDB, [0, .. Enumerable.Repeat((byte)1, 64)]), .. Segment(0xC0, [8, .. Be16(20), .. Be16(40), 1, 1, 0x11, 0]),
        .. Segment(0xC4, [0, .. new byte[16]]), .. Segment(0xDA, [1, 1, 0, 0, 63, 0]), .. Enumerable.Repeat(fill, bytes), 0xFF, 0xD9,
    ];

    private static byte[] SmallPng() => Png(Ihdr, PngChunk("IDAT", [0x78, 0x9C]), PngChunk("IEND", []));

    /// <summary>Schiller in German with his portrait (a JPEG) and his signature (an SVG, whose thumbnail is a PNG).</summary>
    private static FakeWikipediaWorld Schiller()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Article("Schiller war ein Dichter.", Figure("Schiller_1794.jpg", "Schiller 1794"), Figure("Signatur.svg", "Seine Unterschrift")));
        world.AddImage("Schiller_1794.jpg", Jpeg(1), artist: """<a href="//commons.wikimedia.org/wiki/User:Anton">Anton Graff</a>""", licence: "Public domain");
        world.AddImage("Signatur.svg", SmallPng(), mime: "image/svg+xml");
        return world;
    }

    private static Uri[] Thumbnails(FakeWikipediaWorld world) => [.. world.Requests.Where(r => r.Host == "upload.wikimedia.org")];

    private static async Task<StoredNote> NoteAsync(Env env, string path = Note) => (await env.Store.GetAsync(P(path), Ct))!;

    private static Task<StoredAttachment?> PictureAsync(Env env, string name, string folder = Folder) => env.Store.GetAttachmentAsync(P(folder + "/" + name), Ct);

    private static async Task<IReadOnlyList<string>> SourceFilesAsync(Env env) =>
        [.. (await env.Store.ListAttachmentsUnderAsync(P("/Wikipedia"), Ct)).Where(a => SourceFolders.IsWithin(a.Path)).Select(a => a.Path.Value).Order(StringComparer.Ordinal)];

    // ----- Adding

    [Fact]
    public async Task Add_stores_pictures_and_embeds_them()
    {
        var env = await NewAsync(Schiller());

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal((Note, (string?)null, 2, 0), (outcome.Path, outcome.Refusal, outcome.Images, outcome.ImagesLeft));
        var note = await NoteAsync(env);
        var images = note.Source!.Images!;
        Assert.Equal(new SourceImage("Schiller 1794.jpg", env.World.Sha1("Schiller_1794.jpg"), "Anton Graff", "Public domain"), images["Schiller_1794.jpg"]);
        Assert.Equal("Signatur.png", images["Signatur.svg"].Stored);
        Assert.Contains(
            "![Schiller 1794](/.wikipedia/Friedrich%20Schiller/Schiller%201794.jpg)\n*Schiller 1794* · Anton Graff · [Public domain](https://commons.wikimedia.org/wiki/File:Schiller_1794.jpg)",
            note.Content, StringComparison.Ordinal);
        Assert.Contains("![Seine Unterschrift](/.wikipedia/Friedrich%20Schiller/Signatur.png)", note.Content, StringComparison.Ordinal);

        var portrait = (await PictureAsync(env, "Schiller 1794.jpg"))!;
        Assert.Equal((P(Note), Source, "image/jpeg", 40, 20), (portrait.SourceOf, portrait.Ref, portrait.Current.MediaType, portrait.Current.Width, portrait.Current.Height));
        var signature = (await PictureAsync(env, "Signatur.png"))!;
        Assert.Equal((P(Note), "image/png"), (signature.SourceOf, signature.Current.MediaType));
    }

    [Fact]
    public async Task One_write_for_note_and_pictures()
    {
        var env = await NewAsync(Schiller());
        var once = 0;
        env.World.Meanwhile = async uri =>
        {
            // Another write takes the signature's place while its thumbnail comes: the whole batch is refused.
            if (uri.Host != "upload.wikimedia.org" || !uri.AbsolutePath.Contains("Signatur") || Interlocked.Increment(ref once) > 1) return;
            var bytes = SmallPng();
            var state = new AttachmentState("image/png", bytes.Length, 40, 20, VersionToken.Of(bytes), await env.Store.PutBlobAsync(Vault, bytes, Ct));
            var batch = new NoteBatch { AttachmentCreates = { new StoredAttachment(P(Folder + "/Signatur.png"), state, 1, "Wikipedia", DateTime.UtcNow, [], null, Source, SourceOf: P(Note)) } };
            Assert.Empty(await env.Store.TryCommitAsync(batch, "Wikipedia", Source, DateTime.UtcNow, Ct));
        };

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.NotNull(outcome.Refusal);
        Assert.Null(outcome.Path);
        Assert.Null(await env.Store.GetAsync(P(Note), Ct));
        Assert.Null(await PictureAsync(env, "Schiller 1794.jpg"));
    }

    [Fact]
    public void Thirty_cap_main_language_first()
    {
        List<string> de = [.. Enumerable.Range(1, 20).Select(i => $"De_{i}.jpg")];
        List<string> en = [.. Enumerable.Range(1, 5).Select(i => $"De_{i}.jpg"), .. Enumerable.Range(1, 20).Select(i => $"En_{i}.jpg")];

        var candidates = ArticleImages.Candidates(new Dictionary<string, IReadOnlyList<string>> { ["en"] = en, ["de"] = de, ["fr"] = ["Fr_1.jpg"] }, "de");
        var selected = ArticleImages.Select(candidates, f => f != "De_2.ogg" && f != "De_3.jpg");

        Assert.Equal([.. de, .. Enumerable.Range(1, 20).Select(i => $"En_{i}.jpg"), "Fr_1.jpg"], candidates);
        Assert.Equal(WikipediaClient.MaxImages, selected.Count);
        Assert.Equal([.. de.Where(f => f != "De_3.jpg"), .. Enumerable.Range(1, 11).Select(i => $"En_{i}.jpg")], selected);
    }

    [Fact]
    public void At_most_150_files_are_asked()
    {
        var files = Enumerable.Range(1, 200).Select(i => $"Bild_{i}.jpg").ToList();

        Assert.Equal(files.Take(ArticleImages.MaxAsked), ArticleImages.Candidates(new Dictionary<string, IReadOnlyList<string>> { ["de"] = files }, "de"));
        Assert.Equal(150, ArticleImages.MaxAsked);
    }

    /// <summary>An article of <paramref name="pictures"/> pictures after <paramref name="before"/>, which aren't (audio,
    /// video, a file Commons doesn't know).</summary>
    private static FakeWikipediaWorld Gallery(int pictures, params (string File, string? Mime)[] before)
    {
        var world = new FakeWikipediaWorld();
        var files = before.Select(b => b.File).Concat(Enumerable.Range(1, pictures).Select(i => $"Bild_{i}.jpg")).ToList();
        world.Add("de", "Weimar", "Q3955", Article("Weimar ist eine Stadt.", files.Select(f => Figure(f, f[..^4].Replace('_', ' ')))));
        foreach (var (file, mime) in before.Where(b => b.Mime is not null)) world.AddImage(file, Jpeg(), mime: mime!);
        for (var i = 1; i <= pictures; i++) world.AddImage($"Bild_{i}.jpg", Jpeg(i));
        return world;
    }

    [Fact]
    public async Task Non_pictures_take_no_places()
    {
        var env = await NewAsync(Gallery(32, ("Rede.ogg", "audio/ogg"), ("Film.webm", "video/webm"), ("Fehlt.jpg", null)));

        var outcome = Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.Equal((30, 2), (outcome.Images, outcome.ImagesLeft));
        var images = (await NoteAsync(env, "/Wikipedia/Weimar.md")).Source!.Images!;
        Assert.Equal(Enumerable.Range(1, 30).Select(i => $"Bild_{i}.jpg").Order(StringComparer.Ordinal), images.Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task More_than_thirty_pictures_leave_links_counted()
    {
        var env = await NewAsync(Gallery(35));

        var outcome = Assert.Single(await env.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.Equal((30, 5), (outcome.Images, outcome.ImagesLeft));
        var note = await NoteAsync(env, "/Wikipedia/Weimar.md");
        Assert.Equal(30, note.Source!.Images!.Count);
        Assert.Contains("![Bild 30](/.wikipedia/Weimar/Bild%2030.jpg)", note.Content, StringComparison.Ordinal);
        Assert.Contains("[Image: Bild 31](https://commons.wikimedia.org/wiki/File:Bild_31.jpg)", note.Content, StringComparison.Ordinal);
        Assert.Equal(30, (await env.Store.ListAttachmentsUnderAsync(P("/Wikipedia"), Ct)).Count(a => SourceFolders.IsWithin(a.Path)));
    }

    /// <summary>The portrait comes as <paramref name="bytes"/> where Commons says <paramref name="mime"/>: it stays a link,
    /// and the article comes.</summary>
    private async Task AssertStaysLinkAsync(byte[]? bytes, string mime = "image/jpeg", Func<Uri, bool>? down = null)
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Article("Schiller war ein Dichter.", Figure("Schiller_1794.jpg", "Schiller 1794")));
        world.AddImage("Schiller_1794.jpg", bytes ?? Jpeg(), mime: mime);
        if (down is not null) world.Down = down;
        var env = await NewAsync(world);

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal((Note, (string?)null, 0, 1), (outcome.Path, outcome.Refusal, outcome.Images, outcome.ImagesLeft));
        var note = await NoteAsync(env);
        Assert.Contains("[Image: Schiller 1794](https://commons.wikimedia.org/wiki/File:Schiller_1794.jpg)", note.Content, StringComparison.Ordinal);
        Assert.Null(note.Source!.Images);
        Assert.Empty(await SourceFilesAsync(env));
    }

    [Fact]
    public Task Failed_thumbnail_stays_link_article_comes() => AssertStaysLinkAsync(null, down: uri => uri.Host == "upload.wikimedia.org");

    [Fact]
    public Task Mime_mismatch_stays_link() => AssertStaysLinkAsync(Riff(WebpChunk("VP8L", [0x2F, 0x27, 0x00, 0x13, 0x00])));

    [Fact]
    public Task Oversized_header_stays_link() =>
        AssertStaysLinkAsync(Png(PngChunk("IHDR", [.. Be32(100_000), .. Be32(100_000), 8, 6, 0, 0, 0]), PngChunk("IDAT", [0x78, 0x9C]), PngChunk("IEND", [])), "image/png");

    [Fact]
    public async Task Metadata_stripped()
    {
        var env = await NewAsync(Schiller());

        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        var portrait = (await PictureAsync(env, "Schiller 1794.jpg"))!;
        var stored = Encoding.Latin1.GetString((await StoreAttachments.ReadBytesAsync(env.Store, portrait.Path, portrait.Current, Ct))!);
        Assert.StartsWith("\xFF\xD8", stored, StringComparison.Ordinal);
        Assert.DoesNotContain("GPS48N", stored, StringComparison.Ordinal);
        Assert.DoesNotContain("Alice", stored, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Storage_full_leaves_links_and_says_so()
    {
        var quota = app.PublicApi.Services.GetRequiredService<StorageQuota>();
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Article("Schiller war ein Dichter.", Figure("A.jpg", "Erstes"), Figure("B.jpg", "Zweites"), Figure("C.jpg", "Drittes")));
        world.AddImage("A.jpg", BigJpeg(300_000, 0x11));
        world.AddImage("B.jpg", BigJpeg(300_000, 0x22));
        world.AddImage("C.jpg", Jpeg(3));
        var env = await NewAsync(world, quota);
        var used = (await quota.FigureAsync(env.User.User.Id, Ct)).Used;
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == env.User.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + 450_000), cancellationToken: Ct);
        quota.OverrideSeen();
        await quota.FigureAsync(env.User.User.Id, Ct);

        var outcome = Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        Assert.Equal((Note, (string?)null, 2, 1, true), (outcome.Path, outcome.Refusal, outcome.Images, outcome.ImagesLeft, outcome.OutOfSpace));
        var note = await NoteAsync(env);
        Assert.Equal(["A.jpg", "C.jpg"], note.Source!.Images!.Keys.Order(StringComparer.Ordinal));
        Assert.Contains("[Image: Zweites](https://commons.wikimedia.org/wiki/File:B.jpg)", note.Content, StringComparison.Ordinal);
        Assert.Equal([Folder + "/A.jpg", Folder + "/C.jpg"], await SourceFilesAsync(env));
    }

    // ----- Updating

    [Fact]
    public async Task Update_fetches_only_changed_sha1()
    {
        var env = await NewAsync(Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var unchanged = Assert.Single(await env.Articles.UpdateAsync(Note, null, Ct));
        Assert.True(unchanged.Unchanged);
        var before = Thumbnails(env.World).Length;
        Assert.Equal(2, before);

        env.World.AddImage("Schiller_1794.jpg", Jpeg(9), artist: "Anton Graff", licence: "Public domain");
        var outcome = Assert.Single(await env.Articles.UpdateAsync(Note, null, Ct));

        Assert.Equal((Note, (string?)null, false), (outcome.Path, outcome.Refusal, outcome.Unchanged));
        var fetched = Assert.Single(Thumbnails(env.World).Skip(before));
        Assert.Contains("Schiller_1794.jpg", fetched.AbsolutePath, StringComparison.Ordinal);
        Assert.Equal(2, (await PictureAsync(env, "Schiller 1794.jpg"))!.Revision);
        Assert.Equal(1, (await PictureAsync(env, "Signatur.png"))!.Revision);
        Assert.Equal(env.World.Sha1("Schiller_1794.jpg"), (await NoteAsync(env)).Source!.Images!["Schiller_1794.jpg"].Sha1);
    }

    /// <summary>A picture the note records but the vault no longer holds is fetched again by the next update.</summary>
    [Fact]
    public async Task Update_fetches_a_missing_picture_again()
    {
        var env = await NewAsync(Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var portrait = (await PictureAsync(env, "Schiller 1794.jpg"))!;
        var at = env.Time.GetUtcNow().UtcDateTime;
        Assert.Empty(await env.Store.TryCommitAsync(new NoteBatch { AttachmentTrashes = { portrait } }, "Wikipedia", Source, at, Ct));
        var before = Thumbnails(env.World).Length;

        var outcome = Assert.Single(await env.Articles.UpdateAsync(Note, null, Ct));

        Assert.Equal((Note, (string?)null, false), (outcome.Path, outcome.Refusal, outcome.Unchanged));
        var fetched = Assert.Single(Thumbnails(env.World).Skip(before));
        Assert.Contains("Schiller_1794.jpg", fetched.AbsolutePath, StringComparison.Ordinal);
        Assert.Equal(portrait.Version, (await PictureAsync(env, "Schiller 1794.jpg"))!.Version);
        Assert.Equal([Folder + "/Schiller 1794.jpg", Folder + "/Signatur.png"], await SourceFilesAsync(env));
        Assert.Equal("Schiller 1794.jpg", (await NoteAsync(env)).Source!.Images!["Schiller_1794.jpg"].Stored);
    }

    [Fact]
    public async Task Update_removes_dropped_pictures()
    {
        var env = await NewAsync(Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));

        env.World["de", "Friedrich Schiller"].Html = Article("Schiller war ein großer Dichter.", Figure("Schiller_1794.jpg", "Schiller 1794"));
        env.World["de", "Friedrich Schiller"].Revision = 2000;
        var outcome = Assert.Single(await env.Articles.UpdateAsync(Note, null, Ct));

        Assert.Equal((Note, 1, 0), (outcome.Path, outcome.Images, outcome.ImagesLeft));
        var note = await NoteAsync(env);
        Assert.Equal(["Schiller_1794.jpg"], note.Source!.Images!.Keys);
        Assert.DoesNotContain("Signatur", note.Content, StringComparison.Ordinal);
        Assert.Equal([Folder + "/Schiller 1794.jpg"], await SourceFilesAsync(env));
    }

    [Fact]
    public async Task Rename_during_update_leaves_no_orphans()
    {
        var world = new FakeWikipediaWorld();
        world.Add("de", "Friedrich Schiller", "Q22670", Article("Schiller war ein Dichter.", Figure("Schiller_1794.jpg", "Schiller 1794")));
        world.AddImage("Schiller_1794.jpg", Jpeg(1));
        var env = await NewAsync(world);
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var kept = (await PictureAsync(env, "Schiller 1794.jpg"))!.Version;

        // A changed portrait and a new picture: both are fetched while she renames the article.
        world.AddImage("Schiller_1794.jpg", Jpeg(9));
        world.AddImage("Signatur.svg", SmallPng(), mime: "image/svg+xml");
        world["de", "Friedrich Schiller"].Html = Article("Schiller war ein Dichter.", Figure("Schiller_1794.jpg", "Schiller 1794"), Figure("Signatur.svg", "Unterschrift"));
        world["de", "Friedrich Schiller"].Revision = 2000;
        var store = new EncryptedNoteStore(Catalog, env.Caller.Credential);
        var shell = new Shell(store, new NoteWriter(store, TimeProvider.System, env.Caller), new NoteMover(store, TimeProvider.System, env.Caller));
        var once = 0;
        world.Meanwhile = async uri =>
        {
            if (uri.Host != "upload.wikimedia.org" || Interlocked.Increment(ref once) > 1) return;
            Assert.False((await shell.RunAsync("mv \"/Wikipedia/Friedrich Schiller.md\" /Wikipedia/Schiller.md", Ct)).IsError);
        };

        var outcome = Assert.Single(await env.Articles.UpdateAsync(Note, null, Ct));

        Assert.Equal($"{Note} was moved or removed meanwhile; nothing was updated.", outcome.Refusal);
        Assert.Equal(["/Wikipedia/.wikipedia/Schiller/Schiller 1794.jpg"], await SourceFilesAsync(env));
        var portrait = (await PictureAsync(env, "Schiller 1794.jpg", "/Wikipedia/.wikipedia/Schiller"))!;
        Assert.Equal((kept, P("/Wikipedia/Schiller.md")), (portrait.Version, portrait.SourceOf));
    }

    [Fact]
    public async Task Switched_off_pictures_stay_readable()
    {
        var env = await NewAsync(Schiller());
        Assert.Single(await env.Articles.AddAsync(["Friedrich Schiller"], "/Wikipedia", Ct));
        var portrait = (await PictureAsync(env, "Schiller 1794.jpg"))!;
        var bytes = await StoreAttachments.ReadBytesAsync(env.Store, portrait.Path, portrait.Current, Ct);
        var off = app.PublicApi.WithWebHostBuilder(b => b.UseSetting("Kumbu:Wikipedia:Enabled", "false"));
        _hosts.Add(off);
        var user = env.User.On(off);

        using var read = await user.GetAsync("/api/files/Wikipedia/.wikipedia/Friedrich%20Schiller/Schiller%201794.jpg");
        using var update = await user.SendAsync(HttpMethod.Post, "/api/wikipedia/update", new { path = Note });

        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        Assert.Equal(bytes, await read.Content.ReadAsByteArrayAsync(Ct));
        Assert.Equal(HttpStatusCode.Forbidden, update.StatusCode);
    }

    // ----- Agents

    [Fact]
    public async Task Agents_limit_counts_thumbnails_too()
    {
        var world = new FakeWikipediaWorld();
        var files = Enumerable.Range(1, 30).Select(i => $"Bild_{i}.jpg").ToList();
        world.Add("de", "Weimar", "Q3955", Article("Weimar ist eine Stadt.", files.Select(f => Figure(f, f[..^4]))));
        world.Add("de", "Erfurt", "Q1729", Article("Erfurt ist eine Stadt."));
        for (var i = 0; i < files.Count; i++) world.AddImage(files[i], Jpeg(i));
        world.Items["Q3955"] = (1, FakeWikipediaWorld.Naming("P17", "Q183"));
        var her = await NewAsync(world);
        var limits = new FetchLimits(Options.Create(new KumbuOptions { Curl = new CurlOptions { PerHour = 37 } }), her.Time);
        var agent = await AgentAsync(her, limits);

        var added = Assert.Single(await agent.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        // A title's page and sitelinks, the article's revision and HTML, its item's statements and their names, one Commons
        // call for its 30 files, and their 30 thumbnails: 37.
        Assert.Equal(("/Wikipedia/Weimar.md", 30), (added.Path, added.Images));
        Assert.Equal(30, Thumbnails(world).Length);
        Assert.Equal(7, world.Requests.Count(r => r.Host != "upload.wikimedia.org"));
        var refused = Assert.Single(await agent.Articles.AddAsync(["Erfurt"], "/Wikipedia", Ct));
        Assert.Equal(FetchRefusals.RateLimited, refused.Code);
        Assert.Equal("You've fetched 37 times in the last hour, the most this server allows; try again later.", refused.Refusal);
    }

    [Fact]
    public async Task Pictures_beyond_the_agents_limit_stay_links()
    {
        var world = new FakeWikipediaWorld();
        var files = Enumerable.Range(1, 30).Select(i => $"Bild_{i}.jpg").ToList();
        world.Add("de", "Weimar", "Q3955", Article("Weimar ist eine Stadt.", files.Select(f => Figure(f, f[..^4]))));
        for (var i = 0; i < files.Count; i++) world.AddImage(files[i], Jpeg(i));
        var her = await NewAsync(world);
        var agent = await AgentAsync(her, new FetchLimits(Options.Create(new KumbuOptions { Curl = new CurlOptions { PerHour = 17 } }), her.Time));

        var added = Assert.Single(await agent.Articles.AddAsync(["Weimar"], "/Wikipedia", Ct));

        Assert.Equal(("/Wikipedia/Weimar.md", 10), (added.Path, added.Images));
        Assert.Equal(10, Thumbnails(world).Length);
    }

    private async Task<Env> AgentAsync(Env her, FetchLimits limits)
    {
        var services = app.PublicApi.Services;
        var vault = (await Catalog.OpenForUserAsync(her.User.User.Id, her.User.UserKey, Ct)).Single(v => v.Name == Vault);
        var keys = services.GetRequiredService<ApiKeys>();
        var (key, _) = await keys.CreateAsync(her.User.User, her.User.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vault.Id] = KeyRight.Write }, Ct);
        var caller = await RequestCaller.ForApiKeyAsync((await keys.ResolveAsync(key, Ct))!, key, Catalog, Ct);
        return Make(her.User, caller, her.World, her.Time, limits);
    }

    [Fact]
    public void Author_html_becomes_plain_text()
    {
        Assert.Equal("Ludovike Simanowiz", ArticleImages.Author("""<a href="//commons.wikimedia.org/wiki/User:L">Ludovike <b>Simanowiz</b></a><script>x</script>""", null));
        Assert.Equal("Anton Graff", ArticleImages.Author("", "<span>Anton\n  Graff</span>"));
        Assert.Equal("Unknown author", ArticleImages.Author("  ", null));
        var long_ = ArticleImages.Author("<p>" + new string('a', 150) + " " + new string('b', 150) + "</p>", null);
        Assert.Equal(200, long_.Length);
        Assert.StartsWith(new string('a', 150) + " b", long_, StringComparison.Ordinal);
    }

    // ----- A proposal in a shared vault

    [Fact]
    public async Task Proposal_applied_writes_pictures()
    {
        var world = Schiller();
        var api = app.PublicApi.WithWebHostBuilder(b => b.ConfigureTestServices(services =>
            services.AddHttpClient(WikipediaServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => world)));
        _hosts.Add(api);
        var alice = (await RestClient.NewAsync(app.PublicApi, "Team")).On(api);
        var bob = (await RestClient.NewAsync(app.PublicApi, "Bobs")).On(api);
        foreach (var user in new[] { alice, bob })
        {
            using var saved = await user.SendAsync(HttpMethod.Put, "/api/account/wikipedia", new { languages = new[] { "de" } });
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        }

        await alice.ShareWithAsync(bob, "Team");
        var vaultId = await alice.VaultIdAsync();
        var key = (await api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            alice.User, alice.UserKey, DateTime.UtcNow, "Claude", new Dictionary<string, KeyRight> { [vaultId] = KeyRight.Write }, Ct)).Key;

        var (isError, text) = await alice.ShAsync("external add Q22670 --to /Team", key);
        Assert.False(isError, text);
        Assert.Empty(Thumbnails(world));

        var caller = RequestCaller.ForSession(alice.User, alice.UserKey, DateTime.UtcNow, true, api.Services.GetRequiredService<VaultCatalog>());
        var store = new EncryptedNoteStore(api.Services.GetRequiredService<VaultCatalog>(), caller.Credential);
        var proposals = api.Services.GetRequiredService<Kumbu.Server.Proposals.Proposals>();
        var doc = Assert.Single(await proposals.OpenOfUserAsync(alice.User.Id, Ct));
        var access = (await caller.OpenVaultsAsync(Ct)).Single(a => a.Id == doc.Vault);
        var sealedNote = Assert.Single(Kumbu.Server.Proposals.Proposals.Open(access.Vault, doc).Notes);
        var proposed = sealedNote.Source!.Images!;
        // What she reviews shows no picture that isn't stored yet: the pictures come as links, and their count is said.
        Assert.DoesNotContain(".wikipedia/", sealedNote.Content, StringComparison.Ordinal);
        Assert.Contains("[Image: Schiller 1794](https://commons.wikimedia.org/wiki/File:Schiller_1794.jpg)", sealedNote.Content, StringComparison.Ordinal);
        Assert.Equal(world.Sha1("Schiller_1794.jpg"), proposed["Schiller_1794.jpg"].Sha1);
        Assert.Equal(world.Sha1("Signatur.svg"), proposed["Signatur.svg"].Sha1);
        Assert.Empty(await store.ListAttachmentsUnderAsync(P("/Team"), Ct));

        // The signature changed on Commons since the agent asked: it comes as a link; the portrait as the agent saw it.
        world.AddImage("Signatur.svg", Png(Ihdr, PngChunk("IDAT", [0x78, 0x9D]), PngChunk("IEND", [])), mime: "image/svg+xml");
        using var listed = await alice.GetAsync("/api/proposals");
        var id = Assert.Single((await RestClient.JsonAsync(listed))["proposals"]!.AsArray())!["id"]!.GetValue<string>();
        using var read = await alice.GetAsync($"/api/proposals/{id}");
        var proposal = await RestClient.JsonAsync(read);
        Assert.Equal("2 images from Wikimedia Commons", proposal["notes"]![0]!["message"]!.GetValue<string>());
        using var approved = await alice.SendAsync(HttpMethod.Post, $"/api/proposals/{id}/approve", new
        {
            revision = proposal["revision"]!.GetValue<long>(),
            seen = proposal["notes"]!.AsArray().Select(n => new { path = n!["path"]!.GetValue<string>(), version = n["version"]?.GetValue<string>() }).ToArray(),
        });

        Assert.Equal(HttpStatusCode.NoContent, approved.StatusCode);
        var note = (await store.GetAsync(P("/Team/Friedrich Schiller.md"), Ct))!;
        Assert.Equal(["Schiller_1794.jpg"], note.Source!.Images!.Keys);
        Assert.Contains("[Image: Seine Unterschrift](https://commons.wikimedia.org/wiki/File:Signatur.svg)", note.Content, StringComparison.Ordinal);
        var portrait = (await store.GetAttachmentAsync(P("/Team/.wikipedia/Friedrich Schiller/Schiller 1794.jpg"), Ct))!;
        Assert.Equal((P("/Team/Friedrich Schiller.md"), Source), (portrait.SourceOf, portrait.Ref));
    }
}
