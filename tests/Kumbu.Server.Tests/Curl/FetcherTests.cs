// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Diagnostics;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Kumbu.Core.Curl;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Net;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Curl;

/// <summary>
/// The fetcher (named sources and curl design §3.3, §3.4, §8) against a TLS server on a loopback port. Names resolve
/// through a test resolver behind <c>PublicAddresses</c>: <c>*.test</c> to 127.0.0.1, which the test handler lets through,
/// and a few to private addresses, which the production check refuses as ever.
/// </summary>
[Collection("mongo")]
public sealed class FetcherTests(MongoFixture fixture) : IAsyncLifetime
{
    private const string Token = "glsa_secret-token-value-3f2a";
    private const string OtherToken = "xi-other-token-value-9c1d";
    private const string Origin = "https://kumbu.test";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly string _curlKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
    private readonly FakeTimeProvider _time = new(DateTimeOffset.UtcNow);
    private readonly CapturedLog _log = new();
    private TlsServer _server = null!;

    public async ValueTask InitializeAsync() => _server = await TlsServer.StartAsync();

    public async ValueTask DisposeAsync() => await _server.DisposeAsync();

    private int Port => _server.Port;

    private string At(string host, string pathAndQuery = "/") => $"https://{host}:{Port}{pathAndQuery}";

    private static readonly Dictionary<string, IPAddress[]> Names = new(StringComparer.OrdinalIgnoreCase)
    {
        ["intra.test"] = [IPAddress.Parse("10.0.0.1")],
        ["meta.test"] = [IPAddress.Parse("169.254.169.254")],
        ["mapped.test"] = [IPAddress.Parse("::ffff:10.0.0.1")],
        ["two.test"] = [IPAddress.Parse("127.0.0.2"), IPAddress.Loopback],
        ["mixed.test"] = [IPAddress.Parse("10.0.0.1"), IPAddress.Loopback],
        ["four.test"] = [IPAddress.Parse("127.0.0.2"), IPAddress.Parse("127.0.0.4"), IPAddress.Parse("127.0.0.5"), IPAddress.Loopback],
        ["five.test"] = [IPAddress.Parse("127.0.0.2"), IPAddress.Parse("127.0.0.4"), IPAddress.Parse("127.0.0.5"), IPAddress.Parse("127.0.0.6"), IPAddress.Loopback],
        ["hole.test"] = [IPAddress.Parse("127.0.0.3"), IPAddress.Loopback],
        ["onlyhole.test"] = [IPAddress.Parse("127.0.0.3")],
    };

    /// <summary>The test's DNS: the names above, every other <c>.test</c> name to 127.0.0.1, an address literal as itself.</summary>
    private static Task<IPAddress[]> Resolve(string host, CancellationToken ct) =>
        IPAddress.TryParse(host, out var literal) ? Task.FromResult<IPAddress[]>([literal])
        : Names.TryGetValue(host, out var named) ? Task.FromResult(named)
        : host.EndsWith(".test", StringComparison.OrdinalIgnoreCase) ? Task.FromResult<IPAddress[]>([IPAddress.Loopback])
        : throw new SocketException((int)SocketError.HostNotFound);

    /// <summary><paramref name="handler"/>: in place of the TLS client, for a test of what the fetcher does with a failure;
    /// <paramref name="connectTimeout"/>: the handler's, shorter than production's.</summary>
    private ServiceProvider Services(CurlOptions? curl = null, Func<HttpMessageHandler>? handler = null, TimeSpan? connectTimeout = null)
    {
        curl ??= new CurlOptions();
        curl.Enabled = true;
        curl.Key = _curlKey;
        var services = new ServiceCollection();
        services.AddLogging(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(_log));
        services.AddSingleton<IOptions<KumbuOptions>>(Options.Create(new KumbuOptions { Curl = curl, PublicUrl = Origin }));
        services.AddSingleton<TimeProvider>(_time);
        services.AddSingleton(_db);
        services.AddSingleton(sp => new CurlKey(curl, NullLogger<CurlKey>.Instance));
        services.AddSingleton<FetchSites>();
        services.AddSingleton<FetchKeys>();
        services.AddSingleton<FetchLog>();
        services.AddSingleton<SourceConfirmations>();
        services.AddSingleton<VaultCatalog>();
        services.AddSingleton<ApiKeys>();
        services.AddSingleton<Connections>();
        services.AddHttpContextAccessor();
        services.AddFetcher();
        var certificate = _server.Certificate;
        services.AddHttpClient(FetcherServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(handler ?? (() =>
        {
            var tls = Fetcher.Handler(Resolve, allowLoopback: true, port: Port, connectTimeout: connectTimeout);
            tls.SslOptions.RemoteCertificateValidationCallback = (_, presented, _, _) => presented?.GetCertHashString() == certificate.GetCertHashString();
            return tls;
        }));
        return services.BuildServiceProvider();
    }

    private async Task<User> UserAsync(string id = "u1", bool anyHost = false)
    {
        await _db.GetCollection<UserDocument>("users").InsertOneAsync(
            new UserDocument { Id = id, Username = id, Display = id, Role = Roles.User, Active = true, FetchAnyHost = anyHost, KeyId = UserCatalog.KeyId(UserKey, id) }, cancellationToken: Ct);
        return new User(id, id, id, Roles.User, true, DateTime.UtcNow, null, null);
    }

    private static Fetcher FetcherOf(ServiceProvider services, User user) => ActivatorUtilities.CreateInstance<Fetcher>(services, Session(services, user));

    /// <summary>Every user's user key in these tests, which opens her fetch key.</summary>
    private static readonly byte[] UserKey = RandomNumberGenerator.GetBytes(32);

    private static RequestCaller Session(ServiceProvider services, User user) =>
        RequestCaller.ForSession(user, UserKey, DateTime.UtcNow, false, services.GetRequiredService<VaultCatalog>());

    /// <summary>The fetch log as <paramref name="user"/> sees it: her own entries, which have no vault here.</summary>
    private static Task<IReadOnlyList<FetchLogEntry>> LoggedAsync(ServiceProvider services, User user) =>
        services.GetRequiredService<FetchLog>().ListAsync(Session(services, user), new FetchLogQuery(null, null, null), FetchLog.MaxList, Ct);

    private static async Task AllowAsync(ServiceProvider services, User user, string host, string? prefixes = null, params HeaderInput[] headers) =>
        await services.GetRequiredService<FetchSites>().AddAsync(
            user.Id, await services.GetRequiredService<FetchKeys>().EnsureAsync(user.Id, UserKey, Ct), new SiteInput([host], prefixes is null ? [] : [.. prefixes.Split(' ')], null, headers), Ct);

    private static HeaderInput Bearer(string value) => new(null, "Authorization", "Bearer", value);

    /// <summary>One person with Grafana allowed (its key as a Bearer token) and the fetcher she runs.</summary>
    private async Task<(Fetcher Fetcher, ServiceProvider Services, User User)> GrafanaAsync(CurlOptions? curl = null, bool anyHost = false)
    {
        var services = Services(curl);
        var user = await UserAsync(anyHost: anyHost);
        await AllowAsync(services, user, $"grafana.test:{Port}", null, Bearer(Token));
        return (FetcherOf(services, user), services, user);
    }

    private static Task<FetchResult> FetchAsync(Fetcher fetcher, string url, string? target = null) =>
        fetcher.FetchAsync(new FetchRequest(new Uri(url), null, target is null ? null : Path(target)), Ct);

    private static VaultPath Path(string text) => VaultPath.TryParse(text, out var path) ? path : throw new ArgumentException(text);

    private static string Text(FetchResult result) => Encoding.UTF8.GetString(result.Body.Span);

    // ---- Where it may go ----

    [Fact]
    public async Task An_allowed_site_is_fetched_with_its_key_by_get_only()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => c.Response.WriteAsync("time,value\n1,2\n");

        var result = await FetchAsync(fetcher, At("grafana.test", "/api/ds/query?from=now-1h"));

        Assert.True(result.IsSuccess, result.Message);
        Assert.Equal(200, result.Status);
        Assert.Equal("time,value\n1,2\n", Text(result));
        var seen = Assert.Single(_server.Seen);
        Assert.Equal("GET", seen.Method);
        Assert.Equal("/api/ds/query?from=now-1h", seen.PathAndQuery);
        Assert.Equal($"Bearer {Token}", seen.Headers["Authorization"]);
        Assert.StartsWith("Kumbu/", seen.Headers["User-Agent"], StringComparison.Ordinal);
        Assert.EndsWith(" (+curl)", seen.Headers["User-Agent"], StringComparison.Ordinal);
        Assert.False(seen.Headers.ContainsKey("Cookie"));
    }

    [Fact]
    public async Task A_host_not_allowed_answers_with_the_link_to_allow_it()
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var result = await FetchAsync(fetcher, "https://evil.example/d/abc?var=1");

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Equal(
            "curl: evil.example isn't among the sites you let your agents fetch from. Allow it: https://kumbu.test/settings/fetching?add=evil.example&path=%2Fd%2F",
            result.Message);
        Assert.Empty(_server.Seen);
    }

    [Theory]
    [InlineData("/fixed.csv")]
    [InlineData("/api/health")]
    [InlineData("/api/")]
    public async Task Saving_the_suggested_site_lets_the_refused_fetch_run(string path)
    {
        var (fetcher, services, user) = await GrafanaAsync();
        _server.Handle = c => c.Response.WriteAsync("ok");
        var refused = await FetchAsync(fetcher, At("data.test", path));
        var query = System.Web.HttpUtility.ParseQueryString(new Uri(refused.Message![(refused.Message!.IndexOf("https://kumbu.test", StringComparison.Ordinal))..]).Query);

        await AllowAsync(services, user, query["add"]!, query["path"]);
        var again = await FetchAsync(fetcher, At("data.test", path));

        Assert.True(again.IsSuccess, again.Message);
        Assert.Equal(path == "/fixed.csv" ? null : "/api/", query["path"]);
    }

    [Fact]
    public async Task A_fetch_carries_no_trace_context_to_the_site()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => c.Response.WriteAsync("ok");
        using var source = new ActivitySource("Kumbu.Tests.Trace");
        using var listener = new ActivityListener
        {
            ShouldListenTo = _ => true,
            Sample = (ref ActivityCreationOptions<ActivityContext> _) => ActivitySamplingResult.AllDataAndRecorded,
        };
        ActivitySource.AddActivityListener(listener);
        using var request = source.StartActivity("request");
        Assert.NotNull(request);
        request.AddBaggage("user", "u1");

        Assert.True((await FetchAsync(fetcher, At("grafana.test", "/api/x"))).IsSuccess);

        var seen = Assert.Single(_server.Seen);
        Assert.DoesNotContain(seen.Headers.Keys, k => k.Equals("traceparent", StringComparison.OrdinalIgnoreCase)
            || k.Equals("tracestate", StringComparison.OrdinalIgnoreCase) || k.Equals("baggage", StringComparison.OrdinalIgnoreCase)
            || k.Equals("Request-Id", StringComparison.OrdinalIgnoreCase) || k.Equals("Correlation-Context", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task The_link_names_the_port_and_leaves_out_a_path_there_is_none_of()
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var result = await FetchAsync(fetcher, At("evil.test"));

        Assert.Equal(
            $"curl: evil.test:{Port} isn't among the sites you let your agents fetch from. Allow it: https://kumbu.test/settings/fetching?add=evil.test%3A{Port}",
            result.Message);
        Assert.Empty(_server.Seen);
    }

    [Theory]
    [InlineData("intra.test")]
    [InlineData("meta.test")]
    [InlineData("mapped.test")]
    public async Task A_host_that_resolves_to_a_private_address_is_refused(string host)
    {
        var services = Services();
        var user = await UserAsync();
        await AllowAsync(services, user, $"{host}:{Port}");

        var result = await FetchAsync(FetcherOf(services, user), At(host));

        Assert.Equal(FetchRefusals.NotPublic, result.Refusal);
        Assert.Equal($"curl: {host}:{Port} resolves to no public address; the server fetches only from the public internet", result.Message);
    }

    [Theory]
    [InlineData("http://grafana.test/")]
    [InlineData("ftp://grafana.test/")]
    public async Task Only_https_is_fetched(string url)
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var result = await FetchAsync(fetcher, url);

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Equal("curl: only https URLs are fetched", result.Message);
        Assert.Empty(_server.Seen);
    }

    [Fact]
    public async Task A_url_with_user_info_is_refused()
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var result = await FetchAsync(fetcher, $"https://user:{Token}@grafana.test:{Port}/");

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Equal("curl: a URL with user info isn't fetched; a key goes in a site's headers, in Settings → Fetching from the web", result.Message);
        Assert.DoesNotContain(Token, result.Message, StringComparison.Ordinal);
        Assert.Empty(_server.Seen);
    }

    [Fact]
    public async Task The_connection_falls_through_to_the_next_acceptable_address()
    {
        var services = Services();
        var user = await UserAsync();
        await AllowAsync(services, user, $"two.test:{Port}");
        await AllowAsync(services, user, $"mixed.test:{Port}");
        var fetcher = FetcherOf(services, user);
        _server.Handle = c => c.Response.WriteAsync("ok");

        // 127.0.0.2 refuses the connection (the server listens on 127.0.0.1 only); 10.0.0.1 is never tried.
        Assert.True((await FetchAsync(fetcher, At("two.test"))).IsSuccess);
        Assert.True((await FetchAsync(fetcher, At("mixed.test"))).IsSuccess);
        Assert.Equal(2, _server.Seen.Count);
    }

    // ---- Redirects ----

    [Fact]
    public async Task A_redirect_to_another_allowed_site_sends_that_sites_headers_only()
    {
        var (fetcher, services, user) = await GrafanaAsync();
        await AllowAsync(services, user, $"other.test:{Port}", null, new HeaderInput(null, "xi-api-key", "", OtherToken));
        _server.Handle = c => c.Request.Host.Host == "grafana.test" ? Redirect(c, At("other.test", "/x")) : c.Response.WriteAsync("there");

        var result = await FetchAsync(fetcher, At("grafana.test", "/r"));

        Assert.True(result.IsSuccess, result.Message);
        Assert.Equal("there", Text(result));
        var hops = _server.Seen.ToArray();
        Assert.Equal(2, hops.Length);
        Assert.Equal($"Bearer {Token}", hops[0].Headers["Authorization"]);
        Assert.False(hops[0].Headers.ContainsKey("xi-api-key"));
        Assert.Equal(OtherToken, hops[1].Headers["xi-api-key"]);
        Assert.False(hops[1].Headers.ContainsKey("Authorization"));
    }

    [Fact]
    public async Task A_relative_redirect_is_resolved_against_the_current_url()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => c.Request.Path == "/a/b" ? Redirect(c, "c?x=1") : c.Response.WriteAsync(c.Request.Path + c.Request.QueryString);

        var result = await FetchAsync(fetcher, At("grafana.test", "/a/b"));

        Assert.Equal("/a/c?x=1", Text(result));
        Assert.Equal($"Bearer {Token}", _server.Seen.Last().Headers["Authorization"]);
    }

    [Fact]
    public async Task A_redirect_to_http_ends_the_fetch()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => Redirect(c, $"http://grafana.test:{Port}/plain");

        var result = await FetchAsync(fetcher, At("grafana.test", "/r"));

        Assert.Equal(FetchRefusals.Redirects, result.Refusal);
        Assert.Equal($"curl: grafana.test:{Port} redirected to a URL that isn't https; not followed", result.Message);
        Assert.Single(_server.Seen);
        Assert.Contains(_log.Lines, l => l.Contains($"grafana.test:{Port}", StringComparison.Ordinal) && l.Contains(FetchRefusals.Redirects, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_redirect_to_a_host_not_allowed_ends_the_fetch_and_sends_it_nothing()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => c.Request.Host.Host == "grafana.test" ? Redirect(c, At("evil.test", "/collect")) : c.Response.WriteAsync("stolen");

        var result = await FetchAsync(fetcher, At("grafana.test", "/r"));

        Assert.Equal(FetchRefusals.Redirects, result.Refusal);
        Assert.Equal(
            $"curl: grafana.test:{Port} redirected to evil.test:{Port}, which isn't among the sites you let your agents fetch from. Allow it: https://kumbu.test/settings/fetching?add=evil.test%3A{Port}",
            result.Message);
        Assert.Single(_server.Seen);
    }

    [Theory]
    [InlineData("https://169.254.169.254/latest/meta-data/")]
    [InlineData("https://[::ffff:10.0.0.1]/")]
    [InlineData("https://10.0.0.1/")]
    public async Task A_redirect_to_a_private_address_ends_the_fetch(string location)
    {
        // Any host on, so the address is what refuses it.
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);
        _server.Handle = c => Redirect(c, location);

        var result = await FetchAsync(fetcher, At("grafana.test", "/r"));

        Assert.Equal(FetchRefusals.Redirects, result.Refusal);
        Assert.StartsWith($"curl: grafana.test:{Port} redirected to ", result.Message, StringComparison.Ordinal);
        Assert.EndsWith(", which resolves to no public address; not followed", result.Message, StringComparison.Ordinal);
        Assert.Single(_server.Seen);
    }

    [Fact]
    public async Task Five_redirects_are_followed_and_the_sixth_is_refused()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        // /hops/n redirects to /hops/n-1, down to /hops/0, which answers.
        _server.Handle = c =>
        {
            var n = int.Parse(c.Request.Path.Value!["/hops/".Length..]);
            return n == 0 ? c.Response.WriteAsync("landed") : Redirect(c, $"/hops/{n - 1}");
        };

        var five = await FetchAsync(fetcher, At("grafana.test", "/hops/5"));
        Assert.Equal("landed", Text(five));
        Assert.Equal(6, _server.Seen.Count);

        var six = await FetchAsync(fetcher, At("grafana.test", "/hops/6"));
        Assert.Equal(FetchRefusals.Redirects, six.Refusal);
        Assert.Equal($"curl: grafana.test:{Port} redirected more than 5 times; not followed", six.Message);
        Assert.Equal(12, _server.Seen.Count);
        Assert.Equal(["/hops/6", "/hops/5", "/hops/4", "/hops/3", "/hops/2", "/hops/1"], _server.Seen.Skip(6).Select(s => s.PathAndQuery));
    }

    // ---- Limits ----

    [Fact]
    public async Task A_body_of_15_megabytes_is_kept_and_one_byte_more_is_too_large()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => c.Response.Body.WriteAsync(new byte[c.Request.Path == "/limit" ? Fetcher.MaxBytes : Fetcher.MaxBytes + 1]).AsTask();

        var limit = await FetchAsync(fetcher, At("grafana.test", "/limit"));
        var over = await FetchAsync(fetcher, At("grafana.test", "/over"));

        Assert.True(limit.IsSuccess);
        Assert.Equal(Fetcher.MaxBytes, limit.Body.Length);
        Assert.Equal(FetchRefusals.TooLarge, over.Refusal);
        Assert.Equal($"curl: the answer from grafana.test:{Port} is larger than 15 MB; nothing was kept", over.Message);
    }

    [Fact]
    public async Task A_gzip_bomb_is_cut_at_15_megabytes_after_decompression()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        var bomb = new MemoryStream();
        await using (var gzip = new GZipStream(bomb, CompressionLevel.SmallestSize, leaveOpen: true))
        {
            await gzip.WriteAsync(new byte[64 * 1024 * 1024], Ct);
        }

        _server.Handle = async c =>
        {
            Assert.Contains("gzip", c.Request.Headers.AcceptEncoding.ToString(), StringComparison.Ordinal);
            c.Response.Headers.ContentEncoding = "gzip";
            await c.Response.Body.WriteAsync(bomb.ToArray());
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/bomb"));

        Assert.True(bomb.Length < 1024 * 1024);
        Assert.Equal(FetchRefusals.TooLarge, result.Refusal);
    }

    [Fact]
    public async Task A_compressed_answer_is_decompressed()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = async c =>
        {
            c.Response.Headers.ContentEncoding = "br";
            await using var brotli = new BrotliStream(c.Response.Body, CompressionLevel.Fastest);
            await brotli.WriteAsync("a,b\n1,2\n"u8.ToArray());
        };

        Assert.Equal("a,b\n1,2\n", Text(await FetchAsync(fetcher, At("grafana.test"))));
    }

    [Fact]
    public async Task A_fetch_is_given_up_after_30_seconds()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => Task.Delay(Timeout.Infinite, c.RequestAborted);

        var fetching = FetchAsync(fetcher, At("grafana.test", "/slow"));
        await _server.ArrivedAsync(1);
        _time.Advance(TimeSpan.FromSeconds(29));
        await Task.Delay(100, Ct);
        Assert.False(fetching.IsCompleted);
        _time.Advance(TimeSpan.FromSeconds(1));
        var result = await fetching.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        Assert.Equal(FetchRefusals.Timeout, result.Refusal);
        Assert.Equal($"curl: grafana.test:{Port} took longer than 30 s; nothing was kept", result.Message);
    }

    [Fact]
    public async Task Response_headers_beyond_64_kilobytes_end_the_fetch()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c =>
        {
            for (var i = 0; i < 20; i++) c.Response.Headers[$"X-Big-{i}"] = new string('a', 4000);
            return c.Response.WriteAsync("x");
        };

        var result = await FetchAsync(fetcher, At("grafana.test"));

        Assert.Equal(FetchRefusals.TooLarge, result.Refusal);
        Assert.Equal($"curl: the headers of the answer from grafana.test:{Port} are larger than 64 KB", result.Message);
    }

    [Fact]
    public async Task A_person_fetches_at_most_per_hour_as_set()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { PerHour = 2 });
        _server.Handle = c => c.Response.WriteAsync("ok");

        Assert.True((await FetchAsync(fetcher, At("grafana.test"))).IsSuccess);
        _time.Advance(TimeSpan.FromMinutes(30));
        Assert.True((await FetchAsync(fetcher, At("grafana.test"))).IsSuccess);
        var third = await FetchAsync(fetcher, At("grafana.test"));
        Assert.Equal(FetchRefusals.RateLimited, third.Refusal);
        Assert.Equal("curl: you've fetched 2 times in the last hour, the most this server allows; try again later", third.Message);

        // A sliding window: the first fetch leaves it an hour after it was made.
        _time.Advance(TimeSpan.FromMinutes(30));
        Assert.True((await FetchAsync(fetcher, At("grafana.test"))).IsSuccess);
        Assert.Equal(FetchRefusals.RateLimited, (await FetchAsync(fetcher, At("grafana.test"))).Refusal);
        Assert.Equal(3, _server.Seen.Count);
    }

    [Fact]
    public async Task A_person_runs_at_most_so_many_fetches_at_once()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { PerUser = 1 });
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _server.Handle = async c =>
        {
            if (c.Request.Path == "/hold") await release.Task;
            await c.Response.WriteAsync("ok");
        };

        var held = FetchAsync(fetcher, At("grafana.test", "/hold"));
        await _server.ArrivedAsync(1);
        var second = await FetchAsync(fetcher, At("grafana.test"));
        release.SetResult();

        Assert.Equal(FetchRefusals.RateLimited, second.Refusal);
        Assert.Equal("curl: 1 of your fetches are running, the most this server runs at once for one person; try again when one has finished", second.Message);
        Assert.True((await held).IsSuccess);
        Assert.True((await FetchAsync(fetcher, At("grafana.test"))).IsSuccess);
    }

    [Fact]
    public async Task The_server_runs_at_most_so_many_fetches_at_once()
    {
        var services = Services(new CurlOptions { Server = 1 });
        var alice = await UserAsync("alice");
        var bob = await UserAsync("bob");
        await AllowAsync(services, alice, $"grafana.test:{Port}");
        await AllowAsync(services, bob, $"grafana.test:{Port}");
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _server.Handle = async c =>
        {
            await release.Task;
            await c.Response.WriteAsync("ok");
        };

        var held = FetchAsync(FetcherOf(services, alice), At("grafana.test"));
        await _server.ArrivedAsync(1);
        var refused = await FetchAsync(FetcherOf(services, bob), At("grafana.test"));
        release.SetResult();

        Assert.Equal(FetchRefusals.RateLimited, refused.Refusal);
        Assert.Equal("curl: the server is fetching for too many people at once; try again in a moment", refused.Message);
        Assert.True((await held).IsSuccess);
    }

    // ---- Any public site ----

    [Fact]
    public async Task Any_host_fetches_other_public_hosts_without_a_key_when_both_switches_are_on()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);
        _server.Handle = c => c.Response.WriteAsync("public");

        var other = await FetchAsync(fetcher, "https://news.test/feed");
        var grafana = await FetchAsync(fetcher, At("grafana.test"));

        Assert.Equal("public", Text(other));
        Assert.True(grafana.IsSuccess);
        var seen = _server.Seen.ToArray();
        Assert.False(seen[0].Headers.ContainsKey("Authorization"));
        Assert.Equal($"Bearer {Token}", seen[1].Headers["Authorization"]);
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task Any_host_needs_both_the_servers_switch_and_the_persons(bool server, bool person)
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = server }, anyHost: person);

        var result = await FetchAsync(fetcher, "https://news.test/");

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Empty(_server.Seen);
    }

    [Fact]
    public async Task Any_host_still_refuses_a_private_address()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);

        Assert.Equal(FetchRefusals.NotPublic, (await FetchAsync(fetcher, "https://intra.test/")).Refusal);
        Assert.Equal(FetchRefusals.NotPublic, (await FetchAsync(fetcher, "https://10.0.0.1/")).Refusal);
    }

    // ---- What comes back ----

    [Fact]
    public async Task Another_status_brings_at_most_500_characters_and_never_half_a_character()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        var body = "a" + string.Concat(Enumerable.Repeat("😀", 2000));
        _server.Handle = c =>
        {
            c.Response.StatusCode = 404;
            return c.Response.WriteAsync(body);
        };

        var result = await FetchAsync(fetcher, At("grafana.test"));

        Assert.False(result.IsSuccess);
        Assert.Null(result.Refusal);
        Assert.Equal((404, "Not Found"), (result.Status, result.Reason));
        // 500 characters would end in half a pair; the high surrogate is left out.
        Assert.Equal("a" + string.Concat(Enumerable.Repeat("😀", 249)), Text(result));
    }

    [Fact]
    public async Task The_declared_and_the_sniffed_type_are_kept_and_an_image_target_gets_its_size()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        var png = FakePdfSidecar.SolidPng(40, 30);
        _server.Handle = c =>
        {
            c.Response.ContentType = "text/plain";
            return c.Response.Body.WriteAsync(png).AsTask();
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/render"), "/Work/panel.png");

        Assert.True(result.IsSuccess);
        Assert.Equal("text/plain", result.ContentType);
        Assert.Equal("image/png", result.Sniffed);
        Assert.Equal((40, 30), result.Dimensions);
        Assert.Null((await FetchAsync(fetcher, At("grafana.test", "/render"), "/Work/panel.bin")).Dimensions);
    }

    /// <summary>What the site chose of the type and the status's phrase reaches the agent and the log only bounded
    /// (audit 0.8.0, L8-09): the media type and charset, and the standard phrase.</summary>
    [Fact]
    public async Task Only_the_media_type_charset_and_the_standard_reason_phrase_are_kept()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c =>
        {
            c.Response.Headers.ContentType = $"text/csv; charset=utf-8; note=\"{new string('x', 3000)}\"";
            c.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpResponseFeature>()!.ReasonPhrase = "OK " + new string('y', 3000);
            return c.Response.WriteAsync("a,b\n");
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/x.csv"));

        Assert.True(result.IsSuccess);
        Assert.Equal("text/csv; charset=utf-8", result.ContentType);
        Assert.Equal("OK", result.Reason);
    }

    [Fact]
    public async Task A_url_past_the_bound_is_refused_before_anything_and_its_link_suggests_no_long_prefix()
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var tooLong = await FetchAsync(fetcher, "https://grafana.test/" + new string('p', FetchRequest.MaxUrl));
        var longSegment = await FetchAsync(fetcher, "https://evil.example/" + new string('s', 100) + "/x");

        Assert.Equal(FetchRefusals.NotAllowed, tooLong.Refusal);
        Assert.Equal($"curl: a URL is at most {FetchRequest.MaxUrl} characters long", tooLong.Message);
        Assert.EndsWith("/settings/fetching?add=evil.example", longSegment.Message);
        Assert.Empty(_server.Seen);
    }

    [Theory]
    [InlineData("{\"a\":1}", "application/json")]
    [InlineData("a,b\n1,2\n", "text/plain")]
    [InlineData("<!DOCTYPE html><html></html>", "text/html")]
    [InlineData("%PDF-1.7\n", "application/pdf")]
    public void The_type_is_sniffed_from_the_bytes(string body, string expected) =>
        Assert.Equal(expected, Fetcher.Sniff(Encoding.UTF8.GetBytes(body)));

    [Fact]
    public void Bytes_that_arent_text_sniff_as_binary_and_nothing_as_nothing()
    {
        Assert.Equal("application/octet-stream", Fetcher.Sniff([0x00, 0x01, 0xfe]));
        Assert.Null(Fetcher.Sniff([]));
    }

    // ---- curl inspect ----

    [Fact]
    public async Task The_site_a_url_matches_is_shown_masked()
    {
        var (fetcher, _, _) = await GrafanaAsync();

        var site = await fetcher.SiteAsync(new Uri(At("grafana.test", "/api/x")), Ct);

        var header = Assert.Single(site!.Headers);
        Assert.Equal(new FetchHeader("Authorization", "Bearer", "3f2a"), header);
        Assert.False(site.AnyHost);
        Assert.Null(await fetcher.SiteAsync(new Uri(At("news.test")), Ct));
    }

    [Fact]
    public async Task Any_host_is_shown_as_such()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);

        var site = await fetcher.SiteAsync(new Uri("https://news.test/"), Ct);

        Assert.True(site!.AnyHost);
        Assert.Empty(site.Headers);
    }

    // ---- Never a value ----

    [Fact]
    public async Task A_header_value_never_appears_in_answers_or_the_log()
    {
        var (fetcher, services, user) = await GrafanaAsync(new CurlOptions { PerHour = 7 });
        await AllowAsync(services, user, $"other.test:{Port}", null, new HeaderInput(null, "xi-api-key", "", OtherToken));
        _server.Handle = c => c.Request.Path.Value switch
        {
            "/to-other" => Redirect(c, At("other.test", "/x?secret-query=1")),
            "/to-http" => Redirect(c, $"http://grafana.test:{Port}/"),
            "/to-evil" => Redirect(c, At("evil.test", "/")),
            _ => c.Response.WriteAsync("fine"),
        };

        FetchResult[] results =
        [
            await FetchAsync(fetcher, At("grafana.test", "/d?secret-query=1")),
            await FetchAsync(fetcher, At("grafana.test", "/to-other")),
            await FetchAsync(fetcher, At("grafana.test", "/to-http")),
            await FetchAsync(fetcher, At("grafana.test", "/to-evil")),
            await FetchAsync(fetcher, At("evil.test")),
            await FetchAsync(fetcher, $"https://user:{Token}@grafana.test:{Port}/"),
            await FetchAsync(fetcher, At("intra.test")),
            await FetchAsync(fetcher, At("grafana.test")),
            await FetchAsync(fetcher, At("grafana.test")),
        ];
        var site = await fetcher.SiteAsync(new Uri(At("grafana.test")), Ct);

        Assert.Equal(FetchRefusals.RateLimited, results[^1].Refusal);
        var said = string.Join("\n", results.Select(r => $"{r.Message} {r.Reason} {r.ContentType} {Text(r)}")) + site;
        var logged = string.Join("\n", _log.Lines);
        Assert.NotEmpty(_log.Lines);
        var entries = await LoggedAsync(services, user);
        Assert.Equal(results.Length, entries.Count);
        var fetchLog = string.Join("\n", entries) + string.Join("\n", (await _db.GetCollection<BsonDocument>(FetchLog.CollectionName).Find(new BsonDocument()).ToListAsync(Ct)).Select(d => d.ToJson()));
        foreach (var value in new[] { Token, OtherToken, "secret-query" })
        {
            Assert.DoesNotContain(value, said, StringComparison.Ordinal);
            Assert.DoesNotContain(value, logged, StringComparison.Ordinal);
            Assert.DoesNotContain(value, fetchLog, StringComparison.Ordinal);
        }
    }

    // ---- The fetch log ----

    [Fact]
    public async Task Every_fetch_is_logged_with_its_status_site_and_size_and_never_its_query_string()
    {
        var (fetcher, services, user) = await GrafanaAsync();
        _server.Handle = c => c.Request.Path.Value == "/missing"
            ? Task.FromResult(c.Response.StatusCode = StatusCodes.Status404NotFound)
            : c.Response.WriteAsync("time,value\n1,2\n");

        await FetchAsync(fetcher, At("grafana.test", "/api/ds/query?from=now-1h"));
        await FetchAsync(fetcher, At("grafana.test", "/missing?x=1"));
        await FetchAsync(fetcher, "https://evil.example/collect?data=1");

        var entries = await LoggedAsync(services, user);
        Assert.Equal(["not_allowed", "404", "200"], entries.Select(e => e.Status));
        var ok = entries[2];
        Assert.Equal($"grafana.test:{Port}", ok.Host);
        Assert.Equal("/api/ds/query", ok.Path);
        Assert.Equal(15, ok.Bytes);
        Assert.Equal("text/plain", ok.Sniffed);
        Assert.Equal(("u1", FetchLog.WebApp), (ok.Person, ok.App));
        Assert.Equal("/missing", entries[1].Path);
        Assert.Equal(("evil.example", "/collect"), (entries[0].Host, entries[0].Path));
        var site = (await services.GetRequiredService<FetchSites>().ReadAsync(user.Id, await services.GetRequiredService<FetchKeys>().OpenAsync(user.Id, UserKey, Ct), Ct)).Sites.Single().Id;
        var docs = await _db.GetCollection<FetchDocument>(FetchLog.CollectionName).Find(d => d.User == user.Id).SortBy(d => d.Id).ToListAsync(Ct);
        Assert.Equal([site, site, null], docs.Select(d => d.Site));
        Assert.All(docs, d => Assert.Null(d.Vault));
    }

    [Fact]
    public async Task A_log_that_cannot_be_written_leaves_the_fetch_s_answer_as_it_is()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        // Every insert into the log is refused by the database.
        await _db.CreateCollectionAsync(
            FetchLog.CollectionName,
            new CreateCollectionOptions<BsonDocument> { Validator = new BsonDocument("never", new BsonDocument("$exists", true)) },
            Ct);
        _server.Handle = c => c.Response.WriteAsync("fine");

        var result = await FetchAsync(fetcher, At("grafana.test", "/d"));

        Assert.True(result.IsSuccess, result.Message);
        Assert.Equal("fine", Text(result));
        Assert.Contains(_log.Lines, l => l.StartsWith("Error Kumbu.Server.Curl.Fetcher: The fetch log's entry of a fetch from grafana.test", StringComparison.Ordinal));
    }

    // ---- Review round 1 ----

    [Fact]
    public async Task An_answer_that_doesnt_decompress_ends_as_unreachable_through_the_one_exit()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = async c =>
        {
            c.Response.Headers.ContentEncoding = "gzip";
            await c.Response.Body.WriteAsync("this is no gzip at all, only text that claims to be"u8.ToArray());
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/broken"));

        Assert.Equal(FetchRefusals.Unreachable, result.Refusal);
        Assert.Equal($"curl: the answer from grafana.test:{Port} broke off; nothing was kept", result.Message);
        Assert.Contains(_log.Lines, l => l.Contains("curl fetch from", StringComparison.Ordinal) && l.Contains(FetchRefusals.Unreachable, StringComparison.Ordinal));
    }

    [Fact]
    public async Task An_answer_cut_off_mid_body_ends_as_unreachable()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = async c =>
        {
            c.Response.ContentLength = 100_000;
            await c.Response.Body.WriteAsync(new byte[1000]);
            await c.Response.Body.FlushAsync();
            // Time for the headers to be read: a reset drops what the client hasn't read yet.
            await Task.Delay(500);
            c.Abort();
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/cut"));

        Assert.Equal(FetchRefusals.Unreachable, result.Refusal);
        Assert.Equal($"curl: the answer from grafana.test:{Port} broke off; nothing was kept", result.Message);
    }

    [Fact]
    public async Task Any_host_reaches_port_443_only()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);

        var result = await FetchAsync(fetcher, At("news.test", "/feed"));

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Equal(
            $"curl: news.test:{Port} isn't among the sites you let your agents fetch from. Allow it: https://kumbu.test/settings/fetching?add=news.test%3A{Port}",
            result.Message);
        Assert.Null(await fetcher.SiteAsync(new Uri(At("news.test")), Ct));
        Assert.Empty(_server.Seen);
    }

    [Fact]
    public async Task At_most_four_addresses_are_tried()
    {
        var services = Services();
        var user = await UserAsync();
        await AllowAsync(services, user, "four.test");
        await AllowAsync(services, user, "five.test");
        var fetcher = FetcherOf(services, user);

        // Three addresses that refuse, then the server: the fourth is reached; as the fifth it isn't.
        Assert.True((await FetchAsync(fetcher, "https://four.test/")).IsSuccess);
        var five = await FetchAsync(fetcher, "https://five.test/");

        Assert.Equal(FetchRefusals.Unreachable, five.Refusal);
        Assert.Equal("curl: five.test couldn't be reached; nothing was kept", five.Message);
        Assert.Single(_server.Seen);
    }

    [Fact]
    public async Task An_address_that_doesnt_answer_is_given_up_for_the_next()
    {
        using var hole = await HoleAsync();
        {
            var services = Services();
            var user = await UserAsync();
            await AllowAsync(services, user, "hole.test");
            var started = DateTime.UtcNow;

            var result = await FetchAsync(FetcherOf(services, user), "https://hole.test/");

            Assert.True(result.IsSuccess, result.Message);
            Assert.InRange(DateTime.UtcNow - started, PublicAddresses.Curl.PerAddress - TimeSpan.FromSeconds(1), PublicAddresses.Curl.PerAddress + TimeSpan.FromSeconds(5));
        }
    }

    [Fact]
    public async Task A_connection_past_the_connect_timeout_ends_as_unreachable_through_the_one_exit()
    {
        using var hole = await HoleAsync();
        var services = Services(connectTimeout: TimeSpan.FromSeconds(1));
        var user = await UserAsync();
        await AllowAsync(services, user, "onlyhole.test");

        var result = await FetchAsync(FetcherOf(services, user), "https://onlyhole.test/");

        Assert.Equal(FetchRefusals.Unreachable, result.Refusal);
        Assert.Equal("curl: onlyhole.test couldn't be reached; nothing was kept", result.Message);
        Assert.Contains(_log.Lines, l => l.Contains("curl fetch from onlyhole.test", StringComparison.Ordinal) && l.Contains(FetchRefusals.Unreachable, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Any_failure_becomes_unreachable_logged_by_its_type_only()
    {
        var services = Services(handler: () => new ThrowingHandler());
        var user = await UserAsync();
        await AllowAsync(services, user, "grafana.test", null, Bearer(Token));

        var result = await FetchAsync(FetcherOf(services, user), "https://grafana.test/d?secret-query=1");

        Assert.Equal(FetchRefusals.Unreachable, result.Refusal);
        Assert.Equal("curl: grafana.test couldn't be reached; nothing was kept", result.Message);
        var logged = string.Join("\n", _log.Lines);
        Assert.Contains(nameof(InvalidCastException), logged, StringComparison.Ordinal);
        Assert.DoesNotContain(ThrowingHandler.Text, logged, StringComparison.Ordinal);
        Assert.DoesNotContain("secret-query", logged, StringComparison.Ordinal);
        Assert.DoesNotContain(Token, logged, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_callers_own_cancellation_is_not_an_answer()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = c => Task.Delay(Timeout.Infinite, c.RequestAborted);
        using var cancel = new CancellationTokenSource();

        var fetching = fetcher.FetchAsync(new FetchRequest(new Uri(At("grafana.test")), null, null), cancel.Token);
        await _server.ArrivedAsync(1);
        cancel.Cancel();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => fetching);
    }

    [Fact]
    public async Task An_answer_in_broken_brotli_ends_as_unreachable()
    {
        var (fetcher, _, _) = await GrafanaAsync();
        _server.Handle = async c =>
        {
            c.Response.Headers.ContentEncoding = "br";
            await c.Response.Body.WriteAsync("this is no brotli at all, only text that claims to be"u8.ToArray());
        };

        var result = await FetchAsync(fetcher, At("grafana.test", "/broken"));

        Assert.Equal(FetchRefusals.Unreachable, result.Refusal);
        Assert.Equal($"curl: the answer from grafana.test:{Port} broke off; nothing was kept", result.Message);
    }

    /// <summary>A failure no one planned for, with a text that must not reach the log.</summary>
    private sealed class ThrowingHandler : HttpMessageHandler
    {
        public const string Text = "runtime-detail-that-stays-out";

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            throw new InvalidCastException(Text);
    }

    /// <summary>A listener on 127.0.0.3 at the server's port whose queue is full and that never accepts: a connection to it
    /// gets no answer (Linux drops the SYN of a full queue).</summary>
    private async Task<IDisposable> HoleAsync()
    {
        var hole = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
        hole.Bind(new IPEndPoint(IPAddress.Parse("127.0.0.3"), Port));
        hole.Listen(0);
        var sockets = new List<Socket> { hole };
        while (true)
        {
            var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
            sockets.Add(socket);
            using var wait = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
            try
            {
                await socket.ConnectAsync(new IPEndPoint(IPAddress.Parse("127.0.0.3"), Port), wait.Token);
            }
            catch (OperationCanceledException)
            {
                return new Sockets(sockets);
            }

            Assert.True(sockets.Count < 50, "the listener's queue never filled");
        }
    }

    private sealed class Sockets(List<Socket> sockets) : IDisposable
    {
        public void Dispose()
        {
            foreach (var socket in sockets) socket.Dispose();
        }
    }

    [Fact]
    public void The_whole_connection_is_bounded()
    {
        var handler = Fetcher.Handler(Resolve, allowLoopback: false);

        Assert.Equal(TimeSpan.FromSeconds(15), handler.ConnectTimeout);
        Assert.Equal((4, TimeSpan.FromSeconds(5)), (PublicAddresses.Curl.MaxAddresses, PublicAddresses.Curl.PerAddress));
    }

    [Fact]
    public async Task Sites_that_dont_open_say_so_with_the_link_to_add_them_again()
    {
        var services = Services();
        await _db.GetCollection<UserDocument>("users").InsertOneAsync(
            new UserDocument { Id = "u1", Username = "u1", Display = "u1", Role = Roles.User, Active = true, PreviewFetchSites = RandomNumberGenerator.GetBytes(80) }, cancellationToken: Ct);
        var user = new User("u1", "u1", "u1", Roles.User, true, DateTime.UtcNow, null, null);

        var result = await FetchAsync(FetcherOf(services, user), At("grafana.test"));

        Assert.Equal(FetchRefusals.NotAllowed, result.Refusal);
        Assert.Equal("Your saved sites can't be opened on this server any more; add them again: https://kumbu.test/settings/fetching", result.Message);
        Assert.Empty(_server.Seen);
    }

    [Fact]
    public async Task No_site_is_shown_for_a_url_that_isnt_https()
    {
        var (fetcher, _, _) = await GrafanaAsync(new CurlOptions { AnyHost = true }, anyHost: true);

        Assert.Null(await fetcher.SiteAsync(new Uri($"http://grafana.test:{Port}/"), Ct));
        Assert.Null(await fetcher.SiteAsync(new Uri("http://news.test/"), Ct));
    }

    // ---- Helpers ----

    private static Task Redirect(HttpContext context, string location)
    {
        context.Response.StatusCode = StatusCodes.Status302Found;
        context.Response.Headers.Location = location;
        return Task.CompletedTask;
    }

    internal sealed record Seen(string Method, string Host, string PathAndQuery, IReadOnlyDictionary<string, string> Headers);

    /// <summary>A TLS server on 127.0.0.1 with a certificate of its own, for every <c>.test</c> name; it records each request.</summary>
    internal sealed class TlsServer : IAsyncDisposable
    {
        private readonly WebApplication _app;
        private readonly ConcurrentQueue<Seen> _seen = new();
        private readonly SemaphoreSlim _arrived = new(0);

        private TlsServer(WebApplication app, X509Certificate2 certificate)
        {
            _app = app;
            Certificate = certificate;
        }

        public X509Certificate2 Certificate { get; }

        public int Port { get; private set; }

        public Func<HttpContext, Task> Handle { get; set; } = c => c.Response.WriteAsync("ok");

        public IReadOnlyCollection<Seen> Seen => _seen;

        /// <summary>Waits until <paramref name="count"/> more requests have arrived.</summary>
        public async Task ArrivedAsync(int count)
        {
            for (var i = 0; i < count; i++) await _arrived.WaitAsync(TimeSpan.FromSeconds(10));
        }

        public static async Task<TlsServer> StartAsync()
        {
            using var rsa = RSA.Create(2048);
            var request = new CertificateRequest("CN=fetch.test", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
            var names = new SubjectAlternativeNameBuilder();
            names.AddDnsName("*.test");
            request.CertificateExtensions.Add(names.Build());
            using var made = request.CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
            var certificate = X509CertificateLoader.LoadPkcs12(made.Export(X509ContentType.Pfx), null);

            var builder = WebApplication.CreateSlimBuilder();
            builder.WebHost.ConfigureKestrel(k => k.Listen(IPAddress.Loopback, 0, l => l.UseHttps(certificate)));
            builder.Logging.ClearProviders();
            var app = builder.Build();
            var server = new TlsServer(app, certificate);
            app.Run(async context =>
            {
                var headers = context.Request.Headers.ToDictionary(h => h.Key, h => h.Value.ToString(), StringComparer.OrdinalIgnoreCase);
                server._seen.Enqueue(new Seen(context.Request.Method, context.Request.Host.Host, context.Request.Path + context.Request.QueryString, headers));
                server._arrived.Release();
                await server.Handle(context);
            });
            await app.StartAsync();
            var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
            server.Port = new Uri(address).Port;
            return server;
        }

        public async ValueTask DisposeAsync() => await _app.DisposeAsync();
    }
}
