// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Publishing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Mvc.Testing.Handlers;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Publishing;

/// <summary>
/// The anonymous reader endpoint (publish spec §3.12, §3.13, §3.7 deactivation): the code opens the copy and sets a
/// reader cookie of its own; every failure answers alike; the switch and a deactivated owner hide the copy; limits as
/// pairing's; the reader headers on every answer; nothing about readers stored or logged.
/// </summary>
[Collection("app")]
public sealed class ReaderApiTests(KumbuAppFactory app)
{
    private const string Plan = "/Work/Beds/Plan.md";

    private const string PlanText = """
        # Plan for the beds #garden

        Dig on Monday. #todo
        ![[flow.jpg]]
        """;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static readonly WriterRef BySession = WriterRef.ForOwner(WriterRef.Session, null);

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    /// <summary>Small limits: reads and file reads per address, wrong codes per network and server-wide.</summary>
    internal const int ReadsPerAddress = 4;
    internal const int FilesPerAddress = 10;
    internal const int FailuresPerNetwork = 3;
    internal const int FailuresPerServer = 6;

    private WebApplicationFactory<Program> Limited(
        CapturedLog? log = null, int readsPerNetwork = AccountLimits.ReaderReadsPerNetwork, int readsPerServer = AccountLimits.ReaderReadsPerServer,
        int filesPerNetwork = AccountLimits.ReaderFilesPerNetwork, int filesPerServer = AccountLimits.ReaderFilesPerServer) =>
        Limited(Api, log, readsPerNetwork, readsPerServer, filesPerNetwork, filesPerServer);

    /// <summary><paramref name="api"/> with <see cref="ReadsPerAddress"/>, <see cref="FailuresPerNetwork"/> and
    /// <see cref="FailuresPerServer"/>; the caller disposes it.</summary>
    internal static WebApplicationFactory<Program> Limited(
        WebApplicationFactory<Program> api, CapturedLog? log = null, int readsPerNetwork = AccountLimits.ReaderReadsPerNetwork, int readsPerServer = AccountLimits.ReaderReadsPerServer,
        int filesPerNetwork = AccountLimits.ReaderFilesPerNetwork, int filesPerServer = AccountLimits.ReaderFilesPerServer) => api.WithWebHostBuilder(b =>
    {
        b.ConfigureServices(s =>
        {
            s.RemoveAll<AccountLimits>();
            s.AddSingleton(new AccountLimits(
                AccountLimits.RedeemFailuresPerNetwork, AccountLimits.RedeemFailuresPerServer,
                readerReadsPerAddress: ReadsPerAddress, readerFailuresPerNetwork: FailuresPerNetwork, readerFailuresPerServer: FailuresPerServer,
                readerFilesPerAddress: FilesPerAddress, readerReadsPerNetwork: readsPerNetwork, readerReadsPerServer: readsPerServer,
                readerFilesPerNetwork: filesPerNetwork, readerFilesPerServer: filesPerServer));
        });
        if (log is not null) b.ConfigureLogging(l => l.AddProvider(log));
    });

    /// <summary>A stranger's browser: a cookie jar over https, no session, from <see cref="Address"/>. As the reader page,
    /// it keeps the copy id of the last copy read and sends it with a file.</summary>
    internal sealed class Reader(WebApplicationFactory<Program> api, string address) : IDisposable
    {
        public CookieContainer Jar { get; } = new();

        public string Address { get; set; } = address;

        private HttpClient? _client;

        private HttpClient Client => _client ??= api.CreateDefaultClient(new Uri(KumbuAppFactory.PublicUrl), new CookieContainerHandler(Jar));

        public Task<HttpResponseMessage> PostAsync(string code, string? origin = RestClient.Origin) =>
            SendAsync(HttpMethod.Post, "/api/s", JsonSerializer.Serialize(new { code }), origin);

        /// <summary>The code with the reader password a publication may ask for (ADR 0128).</summary>
        public Task<HttpResponseMessage> PostWithPasswordAsync(string code, string password) =>
            SendAsync(HttpMethod.Post, "/api/s", JsonSerializer.Serialize(new { code, password }), RestClient.Origin);

        public Task<HttpResponseMessage> GetAsync(string path = "/api/s") => SendAsync(HttpMethod.Get, path, null, null);

        /// <summary>File <paramref name="index"/> with <paramref name="copy"/>, by default <see cref="Copy"/>.</summary>
        public Task<HttpResponseMessage> FileAsync(object index, string? copy = null) =>
            SendAsync(HttpMethod.Get, $"/api/s/files/{index}", null, null, copy ?? Copy);

        public string? Copy { get; set; }

        private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, string? json, string? origin, string? copy = null)
        {
            using var request = new HttpRequestMessage(method, path);
            if (json is not null) request.Content = new StringContent(json, Encoding.UTF8, "application/json");
            if (origin is not null) request.Headers.Add("Origin", origin);
            if (copy is not null) request.Headers.Add(ReaderApi.CopyHeader, copy);
            request.Headers.Add("X-Forwarded-For", Address);
            var response = await Client.SendAsync(request, Ct);
            if (path == "/api/s" && response.StatusCode == HttpStatusCode.OK)
            {
                await response.Content.LoadIntoBufferAsync(Ct);
                Copy = JsonNode.Parse(await response.Content.ReadAsStringAsync(Ct))!["copy"]?.GetValue<string>();
            }

            return response;
        }

        public Cookie? ReaderCookie => Jar.GetCookies(new Uri(new Uri(KumbuAppFactory.PublicUrl), ReaderApi.CookiePath)).FirstOrDefault(c => c.Name == ReaderApi.Cookie);

        public void Dispose() => _client?.Dispose();
    }

    internal sealed record Published(RestClient Alice, string Code, string Formatted)
    {
        public string Copy => ShareCode.CopyId(Code);
    }

    private Task<Published> PublishedAsync() => PublishedAsync(Api);

    /// <summary>Alice's <c>Work</c> with <see cref="Plan"/> embedding <c>Beds/flow.jpg</c> (a camera's JPEG) and
    /// <paramref name="more"/> images besides, published through <see cref="Publications"/>.</summary>
    internal static async Task<Published> PublishedAsync(WebApplicationFactory<Program> api, int more = 0)
    {
        var alice = await RestClient.NewAsync(api, vault: "Work");
        await alice.CreateFileAsync("Beds/flow.jpg", ImageMetadataTests.JpegWithGps(6));
        for (var i = 1; i <= more; i++) await alice.CreateFileAsync($"Beds/flow-{i}.jpg", ImageMetadataTests.JpegWithGps(6));
        await alice.CreateAsync("Beds/Plan.md", PlanText + string.Concat(Enumerable.Range(1, more).Select(i => $"\n![[flow-{i}.jpg]]")));
        var (notes, access) = await OpenAsync(api, alice);
        var published = await api.Services.GetRequiredService<Publications>()
            .PublishAsync(access, notes, P(Plan), alice.User.Id, alice.Username, BySession, KumbuAppFactory.PublicUrl, Ct);
        var formatted = published.Link[(published.Link.IndexOf('#') + 1)..];
        return new Published(alice, ShareCode.Parse(formatted)!, formatted);
    }

    private static async Task<(EncryptedNoteStore Notes, VaultAccess Access)> OpenAsync(WebApplicationFactory<Program> api, RestClient alice)
    {
        var notes = new EncryptedNoteStore(api.Services.GetRequiredService<VaultCatalog>(), new UserCredential(alice.User.Id, alice.UserKey));
        return (notes, (await notes.UnlockedVaultsAsync(Ct)).Single(a => a.Name == "Work"));
    }

    private async Task WithdrawAsync(RestClient alice)
    {
        var (notes, access) = await OpenAsync(Api, alice);
        await Api.Services.GetRequiredService<Publications>().WithdrawAsync(access, notes, P(Plan), alice.Username, BySession, Ct);
    }

    private async Task SetActiveAsync(RestClient user, bool active)
    {
        var admin = await RestClient.NewAsync(Api, vault: "Admin");
        await app.Database.GetCollection<UserDocument>("users").UpdateOneAsync(u => u.Id == admin.User.Id, Builders<UserDocument>.Update.Set(u => u.Role, Roles.Admin), cancellationToken: Ct);
        Assert.True(await Api.Services.GetRequiredService<Admin>().SetActiveAsync(admin.User, user.User.Id, active, Ct));
    }

    private static string WrongCode() => ShareCode.New();

    /// <summary>Status, every header but <c>Date</c>, and the body: what makes two answers alike.</summary>
    internal static async Task<string> FingerprintAsync(HttpResponseMessage response)
    {
        var headers = response.Headers.Concat(response.Content.Headers)
            .Where(h => h.Key != "Date")
            .OrderBy(h => h.Key, StringComparer.OrdinalIgnoreCase)
            .Select(h => $"{h.Key}: {string.Join(" | ", h.Value)}");
        return $"{(int)response.StatusCode}\n{string.Join('\n', headers)}\n\n{await response.Content.ReadAsStringAsync(Ct)}";
    }

    private static string? SetCookie(HttpResponseMessage response, string name) =>
        response.Headers.TryGetValues("Set-Cookie", out var values) ? values.FirstOrDefault(v => v.StartsWith(name + "=", StringComparison.Ordinal)) : null;

    private static async Task AssertNotFoundAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal(ReaderApi.NotFoundSentence, body["error"]!.GetValue<string>());
        Assert.Null(body["type"]);
    }

    private static async Task AssertCopyAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await RestClient.JsonAsync(response);
        Assert.Equal("Plan for the beds", body["title"]!.GetValue<string>());
        var markdown = body["markdown"]!.GetValue<string>();
        Assert.Contains("Dig on Monday.", markdown, StringComparison.Ordinal);
        Assert.DoesNotContain("#todo", markdown, StringComparison.Ordinal);
        Assert.EndsWith("Z", body["snapshotAt"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Matches("^[0-9a-f]{32}$", body["copy"]!.GetValue<string>());
        var file = Assert.Single(body["files"]!.AsArray())!;
        Assert.Equal(0, file["index"]!.GetValue<int>());
        // The vault's file name stays at home: the page needs only the index.
        Assert.Null(file["name"]);
        Assert.Equal("image/jpeg", file["mediaType"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_right_code_reads_the_copy_and_sets_the_reader_cookie()
    {
        var published = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.101");

        using var response = await reader.PostAsync(published.Formatted.ToLowerInvariant().Replace('-', ' '));

        await AssertCopyAsync(response);
        Assert.Equal($"{ReaderApi.Cookie}={published.Code}; path=/api/s; secure; samesite=strict; httponly", SetCookie(response, ReaderApi.Cookie));
        Assert.Null(SetCookie(response, CallerMiddleware.SessionCookie));
        Assert.Single(response.Headers.GetValues("Set-Cookie"));
    }

    [Fact]
    public async Task A_reload_reads_with_the_cookie_alone()
    {
        var published = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.102");
        using (var first = await reader.PostAsync(published.Formatted)) await AssertCopyAsync(first);
        Assert.NotNull(reader.ReaderCookie);

        using var reload = await reader.GetAsync();

        await AssertCopyAsync(reload);
        Assert.Null(SetCookie(reload, ReaderApi.Cookie));
        Assert.Empty(reader.Jar.GetCookies(new Uri(new Uri(KumbuAppFactory.PublicUrl), "/api/session")));
        Assert.Empty(reader.Jar.GetCookies(new Uri(new Uri(KumbuAppFactory.PublicUrl), "/")));
        // Sent by hand to /api/session, the reader cookie is no session.
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/session");
        request.Headers.Add("Cookie", $"{ReaderApi.Cookie}={published.Code}");
        request.Headers.Add("X-Forwarded-For", reader.Address);
        using var plain = Api.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, BaseAddress = new Uri(KumbuAppFactory.PublicUrl) });
        using var session = await plain.SendAsync(request, Ct);
        Assert.Equal(HttpStatusCode.Unauthorized, session.StatusCode);
    }

    [Fact]
    public async Task A_wrong_and_a_withdrawn_code_answer_alike()
    {
        var withdrawn = await PublishedAsync();
        var deactivated = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.103");
        using (var read = await reader.PostAsync(withdrawn.Formatted)) await AssertCopyAsync(read);
        await WithdrawAsync(withdrawn.Alice);
        await SetActiveAsync(deactivated.Alice, false);

        var answers = new List<(string What, HttpResponseMessage Response)>();
        // The withdrawn one's cookie first, while the jar still holds it.
        answers.Add(("withdrawn cookie", await reader.GetAsync()));
        Assert.Null(reader.ReaderCookie);
        answers.Add(("malformed", await reader.PostAsync("not-a-code")));
        answers.Add(("wrong", await reader.PostAsync(WrongCode())));
        answers.Add(("withdrawn", await reader.PostAsync(withdrawn.Formatted)));
        answers.Add(("deactivated owner", await reader.PostAsync(deactivated.Formatted)));
        answers.Add(("no cookie", await reader.GetAsync()));

        var expected = await FingerprintAsync(answers[0].Response);
        foreach (var (what, response) in answers)
        {
            await AssertNotFoundAsync(response);
            Assert.True(expected == await FingerprintAsync(response), $"{what} answers otherwise");
            Assert.StartsWith($"{ReaderApi.Cookie}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/api/s", SetCookie(response, ReaderApi.Cookie));
            response.Dispose();
        }
    }

    [Fact]
    public async Task Deactivation_hides_and_reactivation_shows()
    {
        var published = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.104");
        await SetActiveAsync(published.Alice, false);

        using (var hidden = await reader.PostAsync(published.Formatted)) await AssertNotFoundAsync(hidden);

        await SetActiveAsync(published.Alice, true);
        using var shown = await reader.PostAsync(published.Formatted);
        await AssertCopyAsync(shown);
    }

    /// <summary>Sets a field of <paramref name="user"/>'s document that the readers have no use for to what no reader could
    /// read: they look at whether the account is active, and at nothing else of it.</summary>
    internal static Task SetUnreadableAsync(IMongoDatabase db, string userId) =>
        db.GetCollection<BsonDocument>("users").UpdateOneAsync(
            Builders<BsonDocument>.Filter.Eq("_id", userId), Builders<BsonDocument>.Update.Set("favouritesSealed", "x"), cancellationToken: Ct);

    [Fact]
    public async Task A_published_note_opens_whatever_else_its_owners_account_holds()
    {
        var published = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.112");
        await SetUnreadableAsync(app.Database, published.Alice.User.Id);

        using var response = await reader.PostAsync(published.Formatted);

        await AssertCopyAsync(response);
    }

    [Fact]
    public async Task Switched_off_reads_nothing()
    {
        var published = await PublishedAsync();
        await using var off = Api.WithWebHostBuilder(b => b.UseSetting("Kumbu:Publish:Enabled", "false"));
        using var offReader = new Reader(off, "203.0.113.105");

        using (var refused = await offReader.PostAsync(published.Formatted))
        {
            Assert.Equal(HttpStatusCode.NotFound, refused.StatusCode);
            var body = await RestClient.JsonAsync(refused);
            Assert.Equal(ReaderApi.OffSentence, body["error"]!.GetValue<string>());
            Assert.Equal(ReaderApi.OffType, body["type"]!.GetValue<string>());
            Assert.Null(SetCookie(refused, ReaderApi.Cookie));
        }

        using var onReader = new Reader(Api, "203.0.113.105");
        using var read = await onReader.PostAsync(published.Formatted);
        await AssertCopyAsync(read);
    }

    [Fact]
    public async Task Wrong_codes_are_limited_per_network_and_server()
    {
        var published = await PublishedAsync();
        await using var api = Limited();
        using var reader = new Reader(api, "203.0.113.1");

        for (var i = 0; i < FailuresPerNetwork; i++)
        {
            reader.Address = $"203.0.113.{10 + i}";
            using var wrong = await reader.PostAsync(WrongCode());
            await AssertNotFoundAsync(wrong);
        }

        reader.Address = "203.0.113.20";
        using (var held = await reader.PostAsync(published.Formatted))
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, held.StatusCode);
            Assert.NotNull(held.Headers.RetryAfter);
        }

        using var other = new Reader(api, "198.51.100.20");
        using (var read = await other.PostAsync(published.Formatted)) await AssertCopyAsync(read);

        // Wrong codes from a third network use up the server's allowance: then every network is held.
        for (var i = 0; i < FailuresPerServer - FailuresPerNetwork; i++)
        {
            other.Address = $"192.0.2.{10 + i}";
            using var wrong = await other.PostAsync(WrongCode());
            await AssertNotFoundAsync(wrong);
        }

        other.Address = "198.51.100.21";
        using var everyone = await other.PostAsync(published.Formatted);
        Assert.Equal(HttpStatusCode.TooManyRequests, everyone.StatusCode);
    }

    [Fact]
    public async Task Reads_are_limited_per_address()
    {
        var published = await PublishedAsync();
        await using var api = Limited();
        using var reader = new Reader(api, "203.0.113.30");
        using (var first = await reader.PostAsync(published.Formatted)) await AssertCopyAsync(first);
        for (var i = 1; i < ReadsPerAddress; i++)
        {
            using var again = await reader.GetAsync();
            await AssertCopyAsync(again);
        }

        using var limited = await reader.GetAsync();
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.NotNull(limited.Headers.RetryAfter);

        reader.Address = "203.0.113.31";
        using var elsewhere = await reader.GetAsync();
        await AssertCopyAsync(elsewhere);
    }

    [Fact]
    public async Task Every_reader_answer_carries_its_headers()
    {
        var published = await PublishedAsync();
        await using var api = Limited();
        var answers = new List<(string What, HttpResponseMessage Response)>();
        var octet = 40;
        foreach (var endpoint in new[] { "POST /api/s", "GET /api/s", "GET /api/s/files/0" })
        {
            using var reader = new Reader(api, $"203.0.113.{octet++}");
            Task<HttpResponseMessage> Send() => endpoint switch
            {
                "POST /api/s" => reader.PostAsync(published.Formatted),
                "GET /api/s" => reader.GetAsync(),
                _ => reader.FileAsync(0),
            };

            // Without the cookie the GETs fail; the POST fails with a wrong code.
            answers.Add(($"{endpoint} 404", endpoint.StartsWith("POST", StringComparison.Ordinal) ? await reader.PostAsync(WrongCode()) : await Send()));
            if (!endpoint.StartsWith("POST", StringComparison.Ordinal)) (await reader.PostAsync(published.Formatted)).Dispose();
            answers.Add(($"{endpoint} 200", await Send()));
            for (var i = 0; i < (endpoint.EndsWith("/0", StringComparison.Ordinal) ? FilesPerAddress : ReadsPerAddress); i++) (await Send()).Dispose();
            answers.Add(($"{endpoint} 429", await Send()));
        }

        foreach (var (what, response) in answers)
        {
            var status = what[^3..];
            Assert.True(status == ((int)response.StatusCode).ToString(System.Globalization.CultureInfo.InvariantCulture), $"{what} answered {(int)response.StatusCode}");
            Assert.Equal("noindex, nofollow", string.Join(", ", response.Headers.GetValues("X-Robots-Tag")));
            Assert.Equal("no-referrer", string.Join(", ", response.Headers.GetValues("Referrer-Policy")));
            Assert.Equal("no-store", response.Headers.CacheControl!.ToString());
            response.Dispose();
        }
    }

    [Fact]
    public async Task A_file_reads_with_the_cookie_and_its_media_type()
    {
        var published = await PublishedAsync();
        using var stranger = new Reader(Api, "203.0.113.106");
        using var noCookie = await stranger.FileAsync(0, published.Copy);
        await AssertNotFoundAsync(noCookie);

        using var reader = new Reader(Api, "203.0.113.107");
        (await reader.PostAsync(published.Formatted)).Dispose();
        Assert.Equal(published.Copy, reader.Copy);
        using var file = await reader.FileAsync(0);

        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("image/jpeg", file.Content.Headers.ContentType!.MediaType);
        Assert.Equal(ImageMetadata.Strip(ImageMetadataTests.JpegWithGps(6), "image/jpeg", Ct), await file.Content.ReadAsByteArrayAsync(Ct));
        Assert.Equal(Security.FileContentPolicy, Assert.Single(file.Headers.GetValues("Content-Security-Policy")));

        foreach (var bad in new[] { "1", "-1", "x", "99999999999" })
        {
            using var response = await reader.FileAsync(bad);
            await AssertNotFoundAsync(response);
            Assert.Equal(await noCookie.Content.ReadAsStringAsync(Ct), await response.Content.ReadAsStringAsync(Ct));
        }

        // A bad index isn't a guess: the cookie stays.
        Assert.NotNull(reader.ReaderCookie);
    }

    [Fact]
    public async Task An_svg_in_a_copy_reads_stripped_under_the_file_content_policy()
    {
        var alice = await RestClient.NewAsync(Api, vault: "Work");
        await alice.CreateFileAsync("Beds/plan.svg", Encoding.UTF8.GetBytes(ImageMetadataTests.InkscapeSvg));
        await alice.CreateAsync("Beds/Drawn.md", "# Drawn\n\n![[plan.svg]]\n");
        var (notes, access) = await OpenAsync(Api, alice);
        var published = await Api.Services.GetRequiredService<Publications>()
            .PublishAsync(access, notes, P("/Work/Beds/Drawn.md"), alice.User.Id, alice.Username, BySession, KumbuAppFactory.PublicUrl, Ct);
        using var reader = new Reader(Api, "203.0.113.108");
        (await reader.PostAsync(published.Link[(published.Link.IndexOf('#') + 1)..])).Dispose();

        using var file = await reader.FileAsync(0);

        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        Assert.Equal("image/svg+xml", file.Content.Headers.ContentType!.MediaType);
        Assert.Equal(ImageMetadata.Strip(Encoding.UTF8.GetBytes(ImageMetadataTests.InkscapeSvg), "image/svg+xml", Ct), await file.Content.ReadAsByteArrayAsync(Ct));
        Assert.Equal(Security.FileContentPolicy, Assert.Single(file.Headers.GetValues("Content-Security-Policy")));
        Assert.Equal("nosniff", Assert.Single(file.Headers.GetValues("X-Content-Type-Options")));
    }

    [Fact]
    public async Task A_copy_with_more_images_than_the_read_allowance_loads()
    {
        var published = await PublishedAsync(Api, more: ReadsPerAddress + 1);
        await using var api = Limited();
        using var reader = new Reader(api, "203.0.113.60");
        (await reader.PostAsync(published.Formatted)).Dispose();

        for (var i = 0; i <= ReadsPerAddress + 1; i++)
        {
            using var file = await reader.FileAsync(i);
            Assert.True(file.StatusCode == HttpStatusCode.OK, $"file {i} answered {(int)file.StatusCode}");
        }

        // The copy's reads are untouched, and the files have an allowance of their own.
        for (var i = 1; i < ReadsPerAddress; i++)
        {
            using var again = await reader.GetAsync();
            Assert.Equal(HttpStatusCode.OK, again.StatusCode);
        }

        for (var i = ReadsPerAddress + 2; i < FilesPerAddress; i++) (await reader.FileAsync(0)).Dispose();
        using var limited = await reader.FileAsync(0);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.NotNull(limited.Headers.RetryAfter);
    }

    [Fact]
    public async Task Reads_are_limited_per_network_and_server()
    {
        var published = await PublishedAsync();
        const int perNetwork = 3, perServer = 5;
        await using var api = Limited(readsPerNetwork: perNetwork, readsPerServer: perServer);
        using var reader = new Reader(api, "203.0.113.70");

        for (var i = 0; i < perNetwork; i++)
        {
            reader.Address = $"203.0.113.{70 + i}";
            using var read = await reader.PostAsync(published.Formatted);
            await AssertCopyAsync(read);
        }

        reader.Address = "203.0.113.79";
        using (var network = await reader.GetAsync())
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, network.StatusCode);
            Assert.NotNull(network.Headers.RetryAfter);
        }

        using var other = new Reader(api, "198.51.100.70");
        for (var i = perNetwork; i < perServer; i++)
        {
            using var read = await other.PostAsync(published.Formatted);
            await AssertCopyAsync(read);
        }

        using var third = new Reader(api, "192.0.2.70");
        using var server = await third.PostAsync(published.Formatted);
        Assert.Equal(HttpStatusCode.TooManyRequests, server.StatusCode);
        Assert.NotNull(server.Headers.RetryAfter);
    }

    [Fact]
    public async Task File_reads_are_limited_per_network_and_server()
    {
        var published = await PublishedAsync();
        const int perNetwork = 3, perServer = 5;
        await using var api = Limited(filesPerNetwork: perNetwork, filesPerServer: perServer);
        using var reader = new Reader(api, "203.0.113.90");
        (await reader.PostAsync(published.Formatted)).Dispose();

        for (var i = 0; i < perNetwork; i++)
        {
            reader.Address = $"203.0.113.{90 + i}";
            using var file = await reader.FileAsync(0);
            Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        }

        reader.Address = "203.0.113.99";
        using (var network = await reader.FileAsync(0))
        {
            Assert.Equal(HttpStatusCode.TooManyRequests, network.StatusCode);
            Assert.NotNull(network.Headers.RetryAfter);
        }

        using var other = new Reader(api, "198.51.100.90");
        (await other.PostAsync(published.Formatted)).Dispose();
        for (var i = perNetwork; i < perServer; i++)
        {
            using var file = await other.FileAsync(0);
            Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        }

        // The server's allowance is used up for files alone: the copy still reads.
        using var third = new Reader(api, "192.0.2.90");
        using (var read = await third.PostAsync(published.Formatted)) await AssertCopyAsync(read);
        using var server = await third.FileAsync(0);
        Assert.Equal(HttpStatusCode.TooManyRequests, server.StatusCode);
        Assert.NotNull(server.Headers.RetryAfter);
    }

    [Fact]
    public async Task A_read_without_a_cookie_takes_no_allowance()
    {
        var published = await PublishedAsync();
        await using var api = Limited(readsPerServer: 1, filesPerServer: 1);
        using var stranger = new Reader(api, "203.0.113.110");

        // More than an address's reads, from more networks than the server allows reads for.
        for (var i = 0; i <= ReadsPerAddress; i++)
        {
            stranger.Address = $"198.51.{100 + i}.110";
            using var read = await stranger.GetAsync();
            await AssertNotFoundAsync(read);
            Assert.StartsWith($"{ReaderApi.Cookie}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/api/s", SetCookie(read, ReaderApi.Cookie));
            using var file = await stranger.FileAsync(0, published.Copy);
            await AssertNotFoundAsync(file);
        }

        using var reader = new Reader(api, "192.0.2.110");
        using (var read = await reader.PostAsync(published.Formatted)) await AssertCopyAsync(read);
        using var image = await reader.FileAsync(0);
        Assert.Equal(HttpStatusCode.OK, image.StatusCode);
    }

    [Fact]
    public async Task A_file_reads_only_with_its_copys_id()
    {
        var x = await PublishedAsync();
        var y = await PublishedAsync();
        await using var api = Limited();
        using var reader = new Reader(api, "203.0.113.80");
        // Tab A reads X, tab B reads Y: the one reader cookie is Y's now.
        (await reader.PostAsync(x.Formatted)).Dispose();
        (await reader.PostAsync(y.Formatted)).Dispose();
        using var missing = await new Reader(api, "203.0.113.81").FileAsync(0, x.Copy);
        var lookup = Convert.ToHexStringLower(ShareCode.Lookup(y.Code));

        // More than the network's wrong codes, so a counted one would show.
        for (var i = 0; i <= FailuresPerNetwork; i++)
        {
            reader.Address = $"203.0.113.{82 + i}";
            foreach (var copy in new[] { x.Copy, "none", y.Copy.ToUpperInvariant(), lookup })
            {
                using var refused = await reader.FileAsync(0, copy);
                await AssertNotFoundAsync(refused);
                Assert.Equal(await missing.Content.ReadAsStringAsync(Ct), await refused.Content.ReadAsStringAsync(Ct));
                Assert.Null(SetCookie(refused, ReaderApi.Cookie));
            }
        }

        using (var none = await reader.GetAsync("/api/s/files/0")) await AssertNotFoundAsync(none);
        Assert.NotNull(reader.ReaderCookie);
        using var file = await reader.FileAsync(0, y.Copy);
        Assert.Equal(HttpStatusCode.OK, file.StatusCode);
        using var read = await reader.PostAsync(x.Formatted);
        await AssertCopyAsync(read);
    }

    [Fact]
    public void A_code_is_read_from_a_small_body()
    {
        var endpoint = Api.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Single(e => e.RoutePattern.RawText == "/api/s/" && e.Metadata.GetMetadata<IHttpMethodMetadata>()!.HttpMethods.Contains("POST"));

        Assert.Equal(1024, endpoint.Metadata.GetMetadata<IRequestSizeLimitMetadata>()?.MaxRequestBodySize);
    }

    [Fact]
    public async Task A_session_beside_it_changes_nothing()
    {
        var published = await PublishedAsync();
        var alice = published.Alice;
        var slots = app.Database.GetCollection<BsonDocument>("user_slots");
        var users = app.Database.GetCollection<BsonDocument>("users");
        // Back by more than the minute within which a session isn't touched again, so a touch would show.
        var back = DateTime.UtcNow - TimeSpan.FromMinutes(5);
        var bySlot = Builders<BsonDocument>.Filter.Eq("user", alice.User.Id) & Builders<BsonDocument>.Filter.Exists("lastUsedAt");
        Assert.True((await slots.UpdateManyAsync(bySlot, Builders<BsonDocument>.Update.Set("lastUsedAt", back), cancellationToken: Ct)).ModifiedCount > 0);
        await users.UpdateOneAsync(
            Builders<BsonDocument>.Filter.Eq("_id", alice.User.Id), Builders<BsonDocument>.Update.Set("lastSignInAt", back).Set("previousSignInAt", back), cancellationToken: Ct);
        async Task<List<string>> StateAsync() =>
            [.. (await slots.Find(Builders<BsonDocument>.Filter.Eq("user", alice.User.Id)).ToListAsync(Ct)).Select(d => d.ToJson()).Order(),
                (await users.Find(Builders<BsonDocument>.Filter.Eq("_id", alice.User.Id)).SingleAsync(Ct)).ToJson()];
        var before = await StateAsync();

        async Task<List<string>> AnswersAsync(Reader reader)
        {
            var bodies = new List<string>();
            foreach (var send in new Func<Task<HttpResponseMessage>>[]
            {
                () => reader.PostAsync(WrongCode()),
                () => reader.GetAsync(),
                () => reader.PostAsync(published.Formatted),
                () => reader.GetAsync(),
                () => reader.FileAsync(0),
            })
            {
                using var response = await send();
                bodies.Add($"{(int)response.StatusCode} {SetCookie(response, ReaderApi.Cookie)} {SetCookie(response, CallerMiddleware.SessionCookie)} {Convert.ToBase64String(await response.Content.ReadAsByteArrayAsync(Ct))}");
            }

            return bodies;
        }

        using var plain = new Reader(Api, "203.0.113.108");
        using var withSession = new Reader(Api, "203.0.113.109");
        withSession.Jar.Add(new Uri(KumbuAppFactory.PublicUrl), new Cookie(CallerMiddleware.SessionCookie, alice.Session, "/"));

        var expected = await AnswersAsync(plain);
        var answers = await AnswersAsync(withSession);

        // Only snapshotAt could differ between two reads, and it doesn't: the same copy.
        Assert.Equal(expected, answers);
        Assert.Equal(before, await StateAsync());
    }

    [Fact]
    public async Task Nothing_about_readers_is_stored()
    {
        var published = await PublishedAsync();
        await app.IndexedAsync();
        await Api.Services.GetRequiredService<Kumbu.Server.Search.SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), Ct);
        var db = app.Database;

        // The ids of every collection's documents. A TTL index (slots, the trash) may take a document left by another
        // test at any moment, so what counts is that reading added none.
        async Task<Dictionary<string, HashSet<BsonValue>>> IdsAsync()
        {
            var ids = new Dictionary<string, HashSet<BsonValue>>();
            foreach (var name in await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
            {
                var found = await db.GetCollection<BsonDocument>(name).Find(FilterDefinition<BsonDocument>.Empty)
                    .Project(Builders<BsonDocument>.Projection.Include("_id")).ToListAsync(Ct);
                ids[name] = [.. found.Select(d => d["_id"])];
            }

            return ids;
        }

        var lookup = ShareCode.Lookup(published.Code);
        Task<BsonDocument> CopyAsync() => db.GetCollection<BsonDocument>("publications").Find(Builders<BsonDocument>.Filter.Eq("lookup", lookup)).SingleAsync(Ct);
        var before = await IdsAsync();
        var copy = (await CopyAsync()).ToBson();

        using var reader = new Reader(Api, "203.0.113.110");
        (await reader.PostAsync(published.Formatted)).Dispose();
        for (var i = 0; i < 8; i++) (await (i % 2 == 0 ? reader.GetAsync() : reader.FileAsync(0))).Dispose();
        (await reader.PostAsync(WrongCode())).Dispose();

        var after = await IdsAsync();
        Assert.Subset(before.Keys.ToHashSet(), after.Keys.ToHashSet());
        Assert.All(after, c => Assert.Subset(before[c.Key], c.Value));
        Assert.Equal(copy, (await CopyAsync()).ToBson());
    }

    [Fact]
    public async Task A_cross_site_post_is_refused()
    {
        var published = await PublishedAsync();
        using var reader = new Reader(Api, "203.0.113.111");

        using var forged = await reader.PostAsync(published.Formatted, origin: "https://evil.example.org");

        Assert.Equal(HttpStatusCode.Forbidden, forged.StatusCode);
        Assert.Null(SetCookie(forged, ReaderApi.Cookie));
        using var missing = await reader.PostAsync(published.Formatted, origin: null);
        Assert.Equal(HttpStatusCode.Forbidden, missing.StatusCode);
    }

    [Fact]
    public async Task The_code_reaches_no_log()
    {
        var published = await PublishedAsync();
        var log = new CapturedLog();
        await using var api = Limited(log);
        using var reader = new Reader(api, "203.0.113.50");
        var wrong = new List<string>();

        (await reader.PostAsync(published.Formatted)).Dispose();
        (await reader.GetAsync()).Dispose();
        (await reader.FileAsync(0)).Dispose();
        (await reader.FileAsync(7)).Dispose();
        (await reader.FileAsync(0, ShareCode.CopyId(WrongCode()))).Dispose();
        for (var i = 0; i <= FailuresPerNetwork; i++)
        {
            reader.Address = $"203.0.113.{51 + i}";
            var code = WrongCode();
            wrong.Add(code);
            (await reader.PostAsync(ShareCode.Format(code))).Dispose();
        }

        // The network's allowance used up, which is logged as a warning, and then held.
        Assert.Contains(log.Lines, l => l.StartsWith("Warning", StringComparison.Ordinal) && l.Contains("share codes", StringComparison.Ordinal));
        var secrets = new[]
            {
                published.Code, published.Formatted, Convert.ToHexStringLower(ShareCode.Lookup(published.Code)), Convert.ToHexString(ShareCode.Lookup(published.Code)),
                Convert.ToBase64String(ShareCode.Lookup(published.Code)), published.Copy,
            }
            .Concat(wrong).Concat(wrong.Select(ShareCode.Format)).Concat(wrong.Select(c => Convert.ToHexStringLower(ShareCode.Lookup(c))))
            .Concat(wrong.Select(c => Convert.ToBase64String(ShareCode.Lookup(c))));
        foreach (var secret in secrets)
        {
            Assert.DoesNotContain(log.Lines, l => l.Contains(secret, StringComparison.OrdinalIgnoreCase));
        }
    }
}
