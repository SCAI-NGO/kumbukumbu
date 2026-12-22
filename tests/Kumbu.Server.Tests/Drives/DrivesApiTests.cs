// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Adding, changing and removing a drive through the web app's API (the WebDAV drives design §3, §4.4, §8, §9),
/// against <see cref="FakeWebDav"/>: sessions only, a pending connection its session's alone, and each refusal its
/// sentence.</summary>
[Collection("app")]
public sealed class DrivesApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    /// <summary>A host that resolves to a private address, which no admin listed.</summary>
    private const string PrivateHost = "nas.example.org";

    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    /// <summary>Requests to <see cref="PrivateHost"/> go through the drives' real handler, which resolves it to a private
    /// address and refuses; every other request to <paramref name="server"/>.</summary>
    private sealed class Routes(FakeWebDav server) : HttpMessageHandler
    {
        private readonly HttpMessageInvoker _fake = new(server, disposeHandler: false);

        /// <summary>Set: every request to the fake server (with <see cref="Holds"/>, those it names) signals
        /// <see cref="Held"/> and waits for this.</summary>
        public TaskCompletionSource? Gate { get; set; }

        public Func<HttpRequestMessage, bool>? Holds { get; set; }

        public SemaphoreSlim Held { get; } = new(0);

        private readonly HttpMessageInvoker _private = new(WebDavServices.Handler([], (_, _) => Task.FromResult(new[] { IPAddress.Parse("192.168.1.10") })));

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (request.RequestUri!.Host == PrivateHost) return await _private.SendAsync(request, cancellationToken);
            if (Gate is { } gate && Holds?.Invoke(request) != false)
            {
                Held.Release();
                await gate.Task.WaitAsync(cancellationToken);
            }

            return await _fake.SendAsync(request, cancellationToken);
        }
    }

    /// <summary>A server whose drives reach <paramref name="server"/> (through <paramref name="routes"/> where given), with
    /// drives allowed unless <paramref name="allowed"/> is false, and a drive's server given a short wait.</summary>
    private WebApplicationFactory<Program> Host(FakeWebDav server, bool allowed = true, Routes? routes = null, TimeSpan? timeout = null)
    {
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", allowed ? "true" : "false");
            b.ConfigureTestServices(s =>
            {
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => routes ?? new Routes(server));
                s.AddSingleton(sp => new WebDavClient(sp.GetRequiredService<IHttpClientFactory>(), NullLogger<WebDavClient>.Instance) { Timeout = timeout ?? TimeSpan.FromMilliseconds(300) });
                s.AddSingleton(new DriveCalls { WaitTime = TimeSpan.FromMilliseconds(100) });
            });
        });
        _hosts.Add(host);
        return host;
    }

    private static FakeWebDav Server()
    {
        var server = new FakeWebDav();
        server.Put("/Notes/plan.md", "# Plan\nThe plan.\n");
        server.Put("/Notes/Sub/deep.md", "# Deep\n");
        server.Put("/Notes/beach.jpg", "not really a picture");
        server.Put("/Private/secret.md", "# Secret\n");
        server.Put("/Photos/one.jpg", "a picture");
        server.Put("/top.md", "# Top\n");
        return server;
    }

    private async Task<(RestClient User, FakeWebDav Server)> UserAsync(bool allowed = true)
    {
        var server = Server();
        return (await RestClient.NewAsync(Host(server, allowed), "Arbeit"), server);
    }

    private static Task<HttpResponseMessage> ConnectAsync(RestClient user, string? address = null, string password = FakeWebDav.Password, string? bearer = null) =>
        user.SendAsync(HttpMethod.Post, "/api/drives/connect", new { address = address ?? FakeWebDav.Base.ToString(), username = FakeWebDav.Username, password }, bearer);

    private static async Task<string> ConnectionAsync(RestClient user)
    {
        using var connected = await ConnectAsync(user);
        Assert.Equal(HttpStatusCode.OK, connected.StatusCode);
        return (await RestClient.JsonAsync(connected))["connection"]!.GetValue<string>();
    }

    /// <summary>A drive named Cloud that picked <paramref name="picks"/>.</summary>
    private static Task CreateAsync(RestClient user, params string[] picks) => CreateNamedAsync(user, "Cloud", picks);

    private static async Task CreateNamedAsync(RestClient user, string name, params string[] picks)
    {
        var connection = await ConnectionAsync(user);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name, picks });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
    }

    private static async Task<JsonNode> OkAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    [Fact]
    public async Task Connect_refuses_when_the_admin_hasnt_allowed_drives()
    {
        var (user, server) = await UserAsync(allowed: false);

        using var connected = await ConnectAsync(user);

        Assert.Equal(HttpStatusCode.Forbidden, connected.StatusCode);
        Assert.Equal("Your admin doesn't allow drives.", await RestClient.ErrorAsync(connected));
        Assert.Empty(server.Requests);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_account_says_whether_drives_are_allowed(bool allowed)
    {
        var (user, server) = await UserAsync(allowed);

        using var response = await user.SendAsync(HttpMethod.Get, "/api/account/drives");

        Assert.Equal(allowed, (await OkAsync(response))["allowed"]!.GetValue<bool>());
        Assert.Empty(server.Requests);
    }

    [Fact]
    public async Task Connect_probes_and_returns_a_pending_connection()
    {
        var (user, server) = await UserAsync();

        using var connected = await ConnectAsync(user, "https://dav.example.org/remote.php/dav/files/chris");

        var json = await OkAsync(connected);
        Assert.Matches("^[0-9a-f]{32}$", json["connection"]!.GetValue<string>());
        Assert.Equal(FakeWebDav.Base.ToString(), json["server"]!.GetValue<string>());
        Assert.Equal("dav.example.org", json["name"]!.GetValue<string>());
        Assert.Equal([("PROPFIND", "/", "0")], server.Requests.Select(r => (r.Method, r.Path, r.Depth)));
        Assert.DoesNotContain(FakeWebDav.Password, json.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Each_connect_failure_has_its_sentence()
    {
        var (user, server) = await UserAsync();

        async Task RefusedAsync(HttpStatusCode status, string sentence, string? address = null, string password = FakeWebDav.Password)
        {
            using var refused = await ConnectAsync(user, address, password);
            Assert.Equal(status, refused.StatusCode);
            Assert.Equal(sentence, await RestClient.ErrorAsync(refused));
        }

        await RefusedAsync(HttpStatusCode.BadRequest, "The server refused the username or password.", password: "wrong");
        await RefusedAsync(HttpStatusCode.BadRequest, "Drives connect over HTTPS only: use the address that starts with https://.", "http://dav.example.org/remote.php/dav/files/chris/");
        await RefusedAsync(HttpStatusCode.BadRequest, "Drives reach public addresses and the private networks your admin allows, never loopback or link-local ones.", $"https://{PrivateHost}/dav/");

        server.RedirectTo = "https://cloud.example.org/remote.php/dav/files/chris/";
        await RefusedAsync(HttpStatusCode.BadRequest, "The server sends this address to https://cloud.example.org/remote.php/dav/files/chris/. Use that address.");
        server.RedirectTo = null;

        // A path the server doesn't have: the commonest mistake, named as one.
        await RefusedAsync(HttpStatusCode.BadRequest, "This address isn't a WebDAV folder. Use the WebDAV address your server shows (Nextcloud: Files › Settings).",
            "https://dav.example.org/remote.php/dav/files/chris/Typo/");

        // No answer and a refused connection read alike, so a connect can't tell a closed port from a filtered one.
        server.Delay = TimeSpan.FromSeconds(5);
        await RefusedAsync(HttpStatusCode.BadGateway, "The server can't be reached right now, or didn't answer within 10 seconds.");
    }

    [Fact]
    public async Task Browse_shows_sizes_and_nothing_is_picked()
    {
        var (user, _) = await UserAsync();
        var connection = await ConnectionAsync(user);

        using var top = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=%2F");

        var rows = (await OkAsync(top)).AsArray().Select(r => r!).ToList();
        Assert.Equal(["Notes", "Photos", "Private", "top.md"], rows.Select(r => r["name"]!.GetValue<string>()));
        var notes = rows[0];
        Assert.Equal("/Notes", notes["path"]!.GetValue<string>());
        Assert.True(notes["folder"]!.GetValue<bool>());
        Assert.True(notes["hasChildren"]!.GetValue<bool>());
        Assert.Equal("# Plan\nThe plan.\n".Length + "# Deep\n".Length + "not really a picture".Length, notes["folderSize"]!.GetValue<long>());
        Assert.Equal("# Top\n".Length, rows[3]["size"]!.GetValue<long>());
        Assert.All(rows, r => Assert.False(r["picked"]!.GetValue<bool>()));

        // A drive's own folders show its picks.
        await CreateAsync(user, "/Notes");
        using var mine = await user.GetAsync("/api/drives/browse?vault=Cloud&folder=%2F");
        Assert.Equal(["Notes"], (await OkAsync(mine)).AsArray().Where(r => r!["picked"]!.GetValue<bool>()).Select(r => r!["name"]!.GetValue<string>()));
        using var below = await user.GetAsync("/api/drives/browse?vault=Cloud&folder=%2FNotes");
        Assert.All((await OkAsync(below)).AsArray(), r => Assert.True(r!["picked"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task Count_stops_at_ten_thousand()
    {
        var (user, server) = await UserAsync();
        for (var i = 0; i < 6_000; i++)
        {
            server.Put($"/Photos/a/{i}.jpg", "x");
            server.Put($"/Photos/b/{i}.md", "x");
        }

        server.Put("/Photos/c/last.md", "x");
        var connection = await ConnectionAsync(user);

        using var counted = await user.GetAsync($"/api/drives/count?connection={connection}&folder=%2FPhotos");

        var json = await OkAsync(counted);
        Assert.Equal(10_000, json["files"]!.GetValue<int>());
        Assert.Equal(3_999, json["indexable"]!.GetValue<int>());
        Assert.True(json["capped"]!.GetValue<bool>());
        Assert.DoesNotContain(server.Requests, r => r.Path == "/Photos/c");

        using var small = await user.GetAsync($"/api/drives/count?connection={connection}&folder=%2FNotes");
        var notes = await OkAsync(small);
        Assert.Equal(3, notes["files"]!.GetValue<int>());
        Assert.Equal(2, notes["indexable"]!.GetValue<int>());
        Assert.False(notes["capped"]!.GetValue<bool>());
        // What the walk summed, for a server that tells no folder size (§3.3): plan.md, deep.md and beach.jpg.
        Assert.Equal(17 + 7 + 20, notes["bytes"]!.GetValue<long>());
    }

    [Fact]
    public async Task Create_needs_a_pick_and_refuses_a_second_drive_on_the_address()
    {
        var (user, _) = await UserAsync();
        var connection = await ConnectionAsync(user);

        using var none = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Equal("Pick at least one folder.", await RestClient.ErrorAsync(none));

        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var view = await RestClient.JsonAsync(created);
        Assert.Equal("Cloud", view["name"]!.GetValue<string>());
        Assert.Equal("webdav", view["kind"]!.GetValue<string>());
        Assert.False(view["canWrite"]!.GetValue<bool>());

        // The connection became the drive.
        using var again = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Other", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);

        var second = await ConnectionAsync(user);
        using var twice = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection = second, name = "Other", picks = new[] { "/Private" } });
        Assert.Equal(HttpStatusCode.Conflict, twice.StatusCode);
        Assert.Equal("You have a drive on this address already: Cloud.", await RestClient.ErrorAsync(twice));
    }

    /// <summary>Gives the user a storage limit of what she has now and <paramref name="room"/> bytes more.</summary>
    private async Task LimitAsync(RestClient user, long room)
    {
        var used = (await user.Api.Services.GetRequiredService<StorageQuota>().FigureAsync(user.User.Id, Ct)).Used;
        await app.Database.GetCollection<UserDocument>("users")
            .UpdateOneAsync(u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.Quota, used + room), cancellationToken: Ct);
    }

    [Fact]
    public async Task Create_refuses_past_the_storage_limit()
    {
        var (user, server) = await UserAsync();
        // /Notes holds two files to index: 60,000 bytes by the estimate; /Private one.
        await LimitAsync(user, 50_000);
        var connection = await ConnectionAsync(user);
        server.Requests.Clear();

        using var refused = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes", "/Private" } });

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, refused.StatusCode);
        Assert.Equal("This vault is out of space.", await RestClient.ErrorAsync(refused));
        Assert.Equal("quota", (await RestClient.JsonAsync(refused))["code"]!.GetValue<string>());
        // The walk stopped once /Notes passed the limit.
        Assert.DoesNotContain(server.Requests, r => r.Path == "/Private");
        using var vaults = await user.GetAsync("/api/vaults");
        Assert.DoesNotContain((await RestClient.JsonAsync(vaults)).AsArray(), v => v!["name"]!.GetValue<string>() == "Cloud");

        // A pick within the limit goes.
        using var fits = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Private" } });
        Assert.Equal(HttpStatusCode.Created, fits.StatusCode);

        // So does a change of picks: an added folder past the limit is refused.
        using var more = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Notes", "/Private" } });
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, more.StatusCode);
    }

    [Fact]
    public async Task Without_a_storage_limit_adding_a_drive_walks_nothing()
    {
        var (user, server) = await UserAsync();
        var connection = await ConnectionAsync(user);
        server.Requests.Clear();

        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes", "/Private" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        // One listing of the picks' parent, to see that they are folders there; no walk.
        Assert.Equal([("PROPFIND", "/", "1")], server.Requests.Select(r => (r.Method, r.Path, r.Depth)));
    }

    [Fact]
    public async Task The_storage_walk_over_several_picks_shares_one_budget()
    {
        var (user, server) = await UserAsync();
        for (var i = 0; i < 6_000; i++)
        {
            server.Put($"/A/{i}.jpg", "x");
            server.Put($"/B/{i}.jpg", "x");
        }

        server.Put("/C/last.md", "x");
        await LimitAsync(user, 1L << 40);
        var connection = await ConnectionAsync(user);
        server.Requests.Clear();

        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/A", "/B", "/C" } });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        // The picks' parent, /A whole, /B until the 10,000th file; /C never.
        Assert.Equal(["/", "/A", "/B"], server.Requests.Select(r => r.Path));
    }

    [Fact]
    public async Task A_pick_not_on_the_server_is_refused_with_a_sentence()
    {
        var (user, _) = await UserAsync();
        var connection = await ConnectionAsync(user);

        foreach (var (pick, picks) in new[] { ("/Gone", new[] { "/Notes", "/Gone" }), ("/top.md", ["/top.md"]), ("/Gone/Deeper", ["/Gone/Deeper"]) })
        {
            using var refused = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks });
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
            Assert.Equal($"The folder {pick} isn't on the server any more.", await RestClient.ErrorAsync(refused));
            Assert.Equal("gone", (await RestClient.JsonAsync(refused))["code"]!.GetValue<string>());
        }

        using var created = await user.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        using var changed = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Notes", "/Gone" } });
        Assert.Equal(HttpStatusCode.BadRequest, changed.StatusCode);
        Assert.Equal("The folder /Gone isn't on the server any more.", await RestClient.ErrorAsync(changed));
    }

    [Fact]
    public async Task A_pending_connection_is_the_sessions_alone()
    {
        var (user, _) = await UserAsync();
        var connection = await ConnectionAsync(user);
        var otherSession = await user.SignInAgainAsync();
        var otherUser = (await RestClient.NewAsync(app.PublicApi, "Arbeit")).On(user.Api);

        foreach (var other in new[] { otherSession, otherUser })
        {
            using var browse = await other.GetAsync($"/api/drives/browse?connection={connection}&folder=%2F");
            Assert.Equal(HttpStatusCode.NotFound, browse.StatusCode);
            Assert.Equal("This connection has ended. Connect to the server again.", await RestClient.ErrorAsync(browse));
            using var create = await other.SendAsync(HttpMethod.Post, "/api/drives", new { connection, name = "Cloud", picks = new[] { "/Notes" } });
            Assert.Equal(HttpStatusCode.NotFound, create.StatusCode);
        }

        using var mine = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=%2F");
        Assert.Equal(HttpStatusCode.OK, mine.StatusCode);
    }

    [Fact]
    public void A_pending_connection_ends_after_15_minutes()
    {
        var time = new FakeTimeProvider(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        var pending = new PendingConnections(time);
        var id = pending.Add("session", FakeWebDav.Base, new DriveCredentials(FakeWebDav.Username, FakeWebDav.Password));

        time.Advance(TimeSpan.FromMinutes(14));
        Assert.NotNull(pending.Get("session", id));
        Assert.Null(pending.Get("other", id));
        time.Advance(TimeSpan.FromMinutes(2));
        Assert.Null(pending.Get("session", id));
    }

    [Fact]
    public async Task Api_keys_cant_add_drives()
    {
        var (user, server) = await UserAsync();
        await CreateAsync(user, "/Notes");
        server.Requests.Clear();
        var key = await user.KeyAsync("agent", KeyRight.Write);

        using var connect = await ConnectAsync(user, bearer: key);
        using var settings = await user.GetAsync("/api/drives/Cloud/settings", key);
        using var picks = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Private" } }, key);

        Assert.Equal(HttpStatusCode.Forbidden, connect.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, settings.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, picks.StatusCode);
        Assert.Empty(server.Requests);
    }

    [Fact]
    public async Task Settings_show_only_the_last_four_of_a_long_password()
    {
        var (user, server) = await UserAsync();
        await CreateAsync(user, "/Notes", "/Private");

        using var read = await user.GetAsync("/api/drives/Cloud/settings");

        var body = await read.Content.ReadAsStringAsync(Ct);
        Assert.DoesNotContain(FakeWebDav.Password, body, StringComparison.Ordinal);
        var json = await OkAsync(read);
        Assert.Equal(FakeWebDav.Base.ToString(), json["address"]!.GetValue<string>());
        Assert.Equal(FakeWebDav.Username, json["username"]!.GetValue<string>());
        // A short password may be a typed account password: none of it is shown.
        Assert.Null(json["passwordEnd"]);
        Assert.Equal(["/Notes", "/Private"], json["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal("ok", json["status"]!.GetValue<string>());
        Assert.Equal(0, json["indexed"]!.GetValue<int>());
        Assert.True(json["indexBytes"]!.GetValue<long>() > 0);

        // A password the server refuses changes nothing.
        using var wrong = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/password", new { password = "not-the-password" });
        Assert.Equal(HttpStatusCode.BadRequest, wrong.StatusCode);
        Assert.Equal("The server refused the username or password.", await RestClient.ErrorAsync(wrong));
        const string AppPassword = "Xk7Lm-Qp2Rs-Tv4Wy-Za6Bc-De8Fg";
        server.Accepts = (_, password) => password == AppPassword;
        using var right = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/password", new { password = AppPassword });
        Assert.Equal("e8Fg", (await OkAsync(right))["passwordEnd"]!.GetValue<string>());
        Assert.Contains(server.Requests, r => r.Method == "PROPFIND" && r.Depth == "0");

        using var unknown = await user.GetAsync("/api/drives/Arbeit/settings");
        Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);
    }

    [Fact]
    public async Task A_new_password_does_not_put_back_a_folder_unpicked_meanwhile()
    {
        var (user, server) = await UserAsync();
        await CreateAsync(user, "/Notes", "/Private");
        const string AppPassword = "Xk7Lm-Qp2Rs-Tv4Wy-Za6Bc-De8Fg";
        var unpicked = false;
        server.Accepts = (_, password) =>
        {
            if (password != AppPassword) return password == FakeWebDav.Password;
            if (!unpicked)
            {
                unpicked = true;
                using var picks = user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Notes" } }).GetAwaiter().GetResult();
                Assert.Equal(HttpStatusCode.OK, picks.StatusCode);
            }

            return true;
        };

        using var changed = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/password", new { password = AppPassword });

        Assert.Equal(["/Notes"], (await OkAsync(changed))["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.True(unpicked);
    }

    [Theory]
    [InlineData("browse")]
    [InlineData("count")]
    [InlineData("connect")]
    [InlineData("nextcloud")]
    public async Task A_drive_named_as_an_endpoint_reaches_its_settings(string name)
    {
        var (user, _) = await UserAsync();
        await CreateNamedAsync(user, name, "/Notes");

        using var read = await user.GetAsync($"/api/drives/{name}/settings");
        Assert.Equal(["/Notes"], (await OkAsync(read))["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        using var picked = await user.SendAsync(HttpMethod.Put, $"/api/drives/{name}/picks", new { picks = new[] { "/Notes", "/Private" } });
        Assert.Equal(["/Notes", "/Private"], (await OkAsync(picked))["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
    }

    [Fact]
    public async Task Changing_picks_drops_the_unpicked_part_of_the_index()
    {
        var (user, _) = await UserAsync();
        await CreateAsync(user, "/Notes", "/Private");
        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        var store = new EncryptedNoteStore(catalog, new UserCredential(user.User.Id, user.UserKey));
        var drive = (await store.UnlockedVaultsAsync(Ct)).Single(v => v.Name == "Cloud").Vault;
        var drives = user.Api.Services.GetRequiredService<DriveStore>();

        // What an indexer would have kept for both picks.
        var (plan, secret) = (P("/Cloud/Notes/plan.md"), P("/Cloud/Private/secret.md"));
        var files = ImmutableDictionary<VaultPath, DriveFile>.Empty
            .Add(plan, new DriveFile("/Notes/plan.md", 10, null, "\"e1\"", true))
            .Add(secret, new DriveFile("/Private/secret.md", 10, null, "\"e2\"", true));
        await drives.SaveListingAsync(drive, new DriveListing(files, [P("/Cloud/Notes"), P("/Cloud/Private")]), Ct);
        foreach (var p in new[] { plan, secret })
        {
            await drives.SaveLinksAsync(drive, p, new DriveLinks([new DriveLinkTarget("Other", 1)], []), Ct);
            var embeddings = new NoteEmbeddings("model", "\"e\"", []);
            await catalog.Embeddings.InsertOneAsync(new SealedDocument { Id = ObjectId.GenerateNewId(), Vault = drive.Id, PathId = drive.PathId(p), Blob = drive.SealEmbeddings(p, embeddings) }, cancellationToken: Ct);
            drive.Embeddings = drive.Embeddings.SetItem(p, embeddings);
        }

        using var changed = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = new[] { "/Notes" } });

        Assert.Equal(["/Notes"], (await OkAsync(changed))["picks"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal([plan], drive.Drive!.Listing.Files.Keys);
        Assert.Equal([P("/Cloud/Notes")], drive.Drive.Listing.Folders);
        Assert.Equal([plan], drive.Drive.Links.Keys);
        Assert.Equal([plan], drive.Embeddings.Keys);
        var mine = Builders<SealedDocument>.Filter.Eq(d => d.Vault, drive.Id);
        Assert.Equal(1, await catalog.DriveLinks.CountDocumentsAsync(mine, cancellationToken: Ct));
        Assert.Equal(1, await catalog.Embeddings.CountDocumentsAsync(mine, cancellationToken: Ct));
        Assert.Equal(["/Notes"], (await drives.SettingsAsync(drive, Ct)).Picks);

        // As another process loads it.
        var loaded = await DriveStore.LoadAsync(catalog, drive, Ct);
        Assert.Equal([plan], loaded.Listing.Files.Keys);
        Assert.Equal([plan], loaded.Links.Keys);

        using var none = await user.SendAsync(HttpMethod.Put, "/api/drives/Cloud/picks", new { picks = Array.Empty<string>() });
        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
    }

    [Fact]
    public async Task Requests_to_drive_servers_are_limited_a_minute()
    {
        Assert.Equal(120, Kumbu.Server.Api.AccountLimits.DriveRequestsPerUser);
        var (user, server) = await UserAsync();
        for (var i = 0; i < Kumbu.Server.Api.AccountLimits.DriveRequestsPerUser; i++)
        {
            using var connected = await ConnectAsync(user);
            Assert.Equal(HttpStatusCode.OK, connected.StatusCode);
        }

        var sent = server.Requests.Count;
        using var refused = await ConnectAsync(user);
        using var started = await user.SendAsync(HttpMethod.Post, "/api/drives/nextcloud", new { address = "https://cloud.example.org" });

        Assert.Equal(HttpStatusCode.TooManyRequests, refused.StatusCode);
        Assert.Equal("You've asked drive servers 120 times in the last minute; try again in a minute.", await RestClient.ErrorAsync(refused));
        Assert.Equal(HttpStatusCode.TooManyRequests, started.StatusCode);
        Assert.Equal(sent, server.Requests.Count);
    }

    [Fact]
    public async Task At_most_two_requests_to_drive_servers_run_at_once_per_person()
    {
        var server = Server();
        var routes = new Routes(server);
        var user = await RestClient.NewAsync(Host(server, routes: routes, timeout: TimeSpan.FromMinutes(1)), "Arbeit");
        var connection = await ConnectionAsync(user);
        routes.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = user.GetAsync($"/api/drives/browse?connection={connection}&folder=/");
        var second = user.GetAsync($"/api/drives/browse?connection={connection}&folder=/Notes");
        await routes.Held.WaitAsync(Ct);
        await routes.Held.WaitAsync(Ct);
        using var third = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=/Photos");

        Assert.Equal(HttpStatusCode.TooManyRequests, third.StatusCode);
        Assert.Equal("2 of your requests to drive servers are still running; try again when one has finished.", await RestClient.ErrorAsync(third));
        routes.Gate.SetResult();
        using var answered = await first;
        using var alsoAnswered = await second;
        Assert.Equal(HttpStatusCode.OK, answered.StatusCode);
        Assert.Equal(HttpStatusCode.OK, alsoAnswered.StatusCode);
        using var after = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=/Photos");
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
    }

    [Fact]
    public async Task Folder_counts_under_way_leave_room_for_other_requests_to_drive_servers()
    {
        var server = Server();
        var routes = new Routes(server) { Holds = r => r.RequestUri!.AbsolutePath.Contains("/Notes/", StringComparison.Ordinal) || r.RequestUri.AbsolutePath.Contains("/Photos/", StringComparison.Ordinal) };
        var user = await RestClient.NewAsync(Host(server, routes: routes, timeout: TimeSpan.FromMinutes(1)), "Arbeit");
        var connection = await ConnectionAsync(user);
        routes.Gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        var first = user.GetAsync($"/api/drives/count?connection={connection}&folder=/Notes");
        var second = user.GetAsync($"/api/drives/count?connection={connection}&folder=/Photos");
        await routes.Held.WaitAsync(Ct);
        await routes.Held.WaitAsync(Ct);
        using var third = await user.GetAsync($"/api/drives/count?connection={connection}&folder=/Private");
        using var browsed = await user.GetAsync($"/api/drives/browse?connection={connection}&folder=/");

        Assert.Equal(HttpStatusCode.TooManyRequests, third.StatusCode);
        Assert.Equal("2 of your folder counts are still running; try again when one has finished.", await RestClient.ErrorAsync(third));
        Assert.Equal(HttpStatusCode.OK, browsed.StatusCode);
        routes.Gate.SetResult();
        using var counted = await first;
        using var alsoCounted = await second;
        Assert.Equal(HttpStatusCode.OK, counted.StatusCode);
        Assert.Equal(HttpStatusCode.OK, alsoCounted.StatusCode);
    }
}
