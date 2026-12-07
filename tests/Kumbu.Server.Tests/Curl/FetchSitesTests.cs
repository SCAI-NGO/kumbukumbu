// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Curl;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Curl;

/// <summary>A person's fetch sites (named sources and curl design §3.1, §3.2): what a site may be, which one a URL
/// matches, and that they are kept sealed under her fetch key, the preview's under the curl key until they move.</summary>
[Collection("mongo")]
public sealed class FetchSitesTests(MongoFixture fixture)
{
    private const string Token = "glsa_secret-token-value-3f2a";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();

    private readonly string _curlKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    private readonly byte[] _fetchKey = VaultCrypto.NewKey();

    private FetchSites Sites(string? curlKey = null, bool anyHost = false, ILogger<FetchSites>? log = null)
    {
        var curl = new CurlOptions { Enabled = true, AnyHost = anyHost, Key = curlKey ?? _curlKey };
        return new FetchSites(_db, new CurlKey(curl, NullLogger<CurlKey>.Instance), Options.Create(new KumbuOptions { Curl = curl }), TimeProvider.System, log ?? NullLogger<FetchSites>.Instance);
    }

    private async Task<FetchSites> WithUserAsync(string id = "u1", bool anyHost = false)
    {
        await _db.GetCollection<UserDocument>("users").InsertOneAsync(
            new UserDocument { Id = id, Username = id, Display = id, Role = Roles.User, Active = true }, cancellationToken: Ct);
        return Sites(anyHost: anyHost);
    }

    private static SiteInput Input(string hosts, string? prefixes = null, params HeaderInput[] headers) =>
        new([.. hosts.Split(' ')], prefixes is null ? [] : [.. prefixes.Split(' ')], null, headers);

    private static Site Saved(string id, string hosts, string? prefixes = null) =>
        new(id, [.. hosts.Split(' ')], prefixes is null ? [] : [.. prefixes.Split(' ')], null, DateTime.UnixEpoch, []);

    // ---- Matching ----

    public static TheoryData<string, string?> Table => new()
    {
        // URL → the id of the site it matches, of: a = grafana.example.com, b = *.example.com, c = *.eu.example.com,
        // d = api.example.com /v1/ and /v1/admin/, e = api.example.com:8443, f = *.example.com /status
        { "https://grafana.example.com/d/abc", "a" },
        { "https://GRAFANA.example.com/", "a" },
        { "https://grafana.example.com:443/", "a" },
        { "https://grafana.example.com:444/", null },
        { "https://other.example.com/", "b" },
        { "https://a.b.c.example.com/", "b" },
        { "https://example.com/", null },
        { "https://badexample.com/", null },
        { "https://example.com.evil.net/", null },
        { "https://x.eu.example.com/", "c" },
        { "https://eu.example.com/", "b" },
        { "https://api.example.com/v1/users", "d" },
        { "https://api.example.com/v1/admin/x", "d" },
        { "https://api.example.com/v2/users", "b" },
        { "https://api.example.com:8443/anything", "e" },
        { "https://other.example.com/status", "f" },
        { "https://other.example.com/status/x", "f" },
        { "https://other.example.com/statusx", "b" },
        { "https://grafana.example.com./d/abc", "a" },
        { "https://xn--bcher-kva.example.com/", "b" },
        { "http://grafana.example.com:443/", null },
        { "http://grafana.example.com/", null },
    };

    [Theory]
    [MemberData(nameof(Table))]
    public void A_url_matches_its_most_specific_site(string url, string? expected)
    {
        Site[] sites =
        [
            Saved("b", "*.example.com"),
            Saved("a", "grafana.example.com"),
            Saved("c", "*.eu.example.com"),
            Saved("d", "api.example.com", "/v1/ /v1/admin/"),
            Saved("e", "api.example.com:8443"),
            Saved("f", "*.example.com", "/status"),
        ];

        Assert.Equal(expected, FetchSites.Match(sites, new Uri(url))?.Id);
    }

    [Fact]
    public void The_longest_prefix_wins_within_the_same_host()
    {
        Site[] sites = [Saved("short", "api.example.com", "/v1/"), Saved("long", "api.example.com", "/v1/admin/")];

        Assert.Equal("long", FetchSites.Match(sites, new Uri("https://api.example.com/v1/admin/users"))?.Id);
        Assert.Equal("short", FetchSites.Match(sites, new Uri("https://api.example.com/v1/users"))?.Id);
        Assert.Null(FetchSites.Match(sites, new Uri("https://api.example.com/")));
    }

    // A decoding server (or Tomcat's path parameters) would read these as a step out of /api/ into /admin.
    [Theory]
    [InlineData("https://api.example.com/api/..%2fadmin")]
    [InlineData("https://api.example.com/api/%2E%2E%2Fadmin")]
    [InlineData("https://api.example.com/api/..%5cadmin")]
    [InlineData("https://api.example.com/api/..;/admin")]
    [InlineData("https://api.example.com/api/x/.%2e/..;x/admin")]
    [InlineData("https://api.example.com/api/a;x%2F..%2F..%2Fadmin")]
    [InlineData("https://api.example.com/api/a;x%5c..%5cadmin")]
    [InlineData("https://api.example.com/api/..%3bx/admin")]
    [InlineData("https://api.example.com/api/..%3B/admin")]
    [InlineData("https://api.example.com/api/a%3bx%2F..%2Fadmin")]
    [InlineData("https://api.example.com/api/a;x;y%2F..;z/admin")]
    [InlineData("https://api.example.com/api/a%2F.%3Bq/admin")]
    // Escaped twice or more (audit 0.8.0, D4): a host that decodes again would read a step up too.
    [InlineData("https://api.example.com/api/%252e%252e%252fadmin")]
    [InlineData("https://api.example.com/api/..%252fadmin")]
    [InlineData("https://api.example.com/api/%25252e%25252e/admin")]
    [InlineData("https://api.example.com/api/..%253b/admin")]
    public void A_dot_segment_plain_or_encoded_matches_no_prefix(string url)
    {
        Site[] sites = [Saved("api", "api.example.com", "/api/")];

        Assert.Null(FetchSites.Match(sites, new Uri(url)));
    }

    [Fact]
    public void A_doubly_escaped_slash_inside_a_segment_stays_below_its_prefix()
    {
        Site[] sites = [Saved("gitlab", "gitlab.example.com", "/api/v4/")];

        Assert.Equal("gitlab", FetchSites.Match(sites, new Uri("https://gitlab.example.com/api/v4/projects/group%252Fproject/issues"))?.Id);
    }

    [Fact]
    public void An_encoded_slash_inside_a_segment_stays_below_its_prefix()
    {
        Site[] sites = [Saved("gitlab", "gitlab.example.com", "/api/v4/")];

        Assert.Equal("gitlab", FetchSites.Match(sites, new Uri("https://gitlab.example.com/api/v4/projects/group%2Fproject/issues"))?.Id);
    }

    [Fact]
    public void A_site_without_prefixes_is_not_affected_by_dot_segments()
    {
        Site[] sites = [Saved("all", "api.example.com")];

        Assert.Equal("all", FetchSites.Match(sites, new Uri("https://api.example.com/api/..%2fadmin"))?.Id);
    }

    [Fact]
    public void An_exact_host_wins_over_a_wildcard_with_a_longer_prefix()
    {
        Site[] sites = [Saved("wild", "*.example.com", "/api/v1/"), Saved("exact", "api.example.com")];

        Assert.Equal("exact", FetchSites.Match(sites, new Uri("https://api.example.com/api/v1/x"))?.Id);
    }

    // ---- What a site may be ----

    [Theory]
    [InlineData("Grafana.Example.COM", "grafana.example.com")]
    [InlineData("bücher.example", "xn--bcher-kva.example")]
    [InlineData("*.Bücher.example", "*.xn--bcher-kva.example")]
    [InlineData("api.example.com:8443", "api.example.com:8443")]
    [InlineData("api.example.com:443", "api.example.com")]
    [InlineData(" api.example.com ", "api.example.com")]
    public void Hosts_are_kept_lower_case_and_as_punycode(string given, string kept)
    {
        Assert.Equal([kept], FetchSites.Normalise(new SiteInput([given], [], null, [])).Hosts);
    }

    [Theory]
    [InlineData("*")]
    [InlineData("*.")]
    [InlineData("*.com")]
    [InlineData("api.*.example.com")]
    [InlineData("a*.example.com")]
    [InlineData("**.example.com")]
    [InlineData("192.168.1.10")]
    [InlineData("10.0.0.1:443")]
    [InlineData("[::1]")]
    [InlineData("::1")]
    [InlineData("2130706433")]
    [InlineData("0x7f.0.0.1")]
    [InlineData("1.2.3.4.5")]
    [InlineData("example.com.")]
    [InlineData("exa mple.com")]
    [InlineData("exa_mple.com")]
    [InlineData("-example.com")]
    [InlineData("https://example.com")]
    [InlineData("example.com/path")]
    [InlineData("user@example.com")]
    [InlineData("example.com:0")]
    [InlineData("example.com:65536")]
    [InlineData("example.com:http")]
    [InlineData("")]
    public void A_host_that_is_no_name_or_matches_too_much_is_refused(string host)
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput([host], [], null, [])));
    }

    [Theory]
    [InlineData("glsa_secret-token-value-3f2a")]
    [InlineData("Bearer glsa_secret-token-value-3f2a")]
    [InlineData("https://glsa_secret-token-value-3f2a")]
    public void A_refused_host_or_name_isnt_echoed_when_it_may_be_a_pasted_key(string typed)
    {
        var host = Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput([typed], [], null, [])));
        var prefix = Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput(["example.com"], [typed], null, [])));
        // A bare token is a well-formed header name; one with a space or a colon isn't, and isn't named back.
        var name = typed.Contains(' ', StringComparison.Ordinal) || typed.Contains(':', StringComparison.Ordinal)
            ? Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null, new HeaderInput(null, typed, "", "value-1234"))))
            : prefix;

        Assert.All(new[] { host, name, prefix }, e => Assert.DoesNotContain("glsa", e.Message, StringComparison.Ordinal));
    }

    [Fact]
    public void A_refused_host_that_looks_like_one_is_named()
    {
        Assert.Contains("'10.0.0.1'", Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput(["10.0.0.1"], [], null, []))).Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Grafana\u202E")]
    [InlineData("Gra\u200Bfana")]
    [InlineData("Line\nbreak")]
    public void A_label_is_plain_text_on_one_line(string escaped)
    {
        var label = System.Text.RegularExpressions.Regex.Unescape(escaped);

        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput(["example.com"], [], label, [])));
    }

    [Fact]
    public void A_site_needs_a_host()
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput([], [], null, [])));
    }

    [Theory]
    [InlineData("api/")]
    [InlineData("")]
    [InlineData("/a b/")]
    [InlineData("/a?b")]
    [InlineData("/a#b")]
    [InlineData("/a/../b/")]
    [InlineData("/a\r\n/")]
    public void A_prefix_starts_with_a_slash_and_is_a_plain_path(string prefix)
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(new SiteInput(["example.com"], [prefix], null, [])));
    }

    [Theory]
    [InlineData("Host")]
    [InlineData("connection")]
    [InlineData("Content-Length")]
    [InlineData("TRANSFER-ENCODING")]
    [InlineData("TE")]
    [InlineData("Upgrade")]
    [InlineData("Proxy-Authorization")]
    [InlineData("proxy-anything")]
    [InlineData("Cookie")]
    [InlineData("Bad Name")]
    [InlineData("Bad:Name")]
    [InlineData("Bad\r\nName")]
    [InlineData("")]
    [InlineData("Naïve")]
    public void Forbidden_and_malformed_header_names_are_refused(string name)
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null, new HeaderInput(null, name, "", "value-1234"))));
    }

    [Theory]
    [InlineData("Authorization", "Bearer", "a.b-c_d~e+f/g=")]
    [InlineData("xi-api-key", "", "sk_0123456789")]
    [InlineData("X-Custom!#$%&'*+.^_`|~", "Token", "with spaces inside")]
    public void Well_formed_headers_are_kept(string name, string prefix, string value)
    {
        var header = Assert.Single(FetchSites.Normalise(Input("example.com", null, new HeaderInput(null, name, prefix, value))).Headers);

        Assert.Equal((name, prefix, value), (header.Name, header.Prefix, header.Value));
    }

    [Theory]
    [InlineData("Bearer\r\nX-Evil: 1", "value-1234")]
    [InlineData("Bearer", "value\r\nX-Evil: 1")]
    [InlineData("Bearer", "value\n1234")]
    [InlineData("Bearer", "välue-1234")]
    [InlineData("Bearer", "value\u00001234")]
    [InlineData("Bearer", "value\t1234")]
    [InlineData("Bearer", "")]
    public void Prefixes_and_values_are_printable_ascii_without_line_breaks(string prefix, string value)
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null, new HeaderInput(null, "Authorization", prefix, value))));
    }

    [Fact]
    public void At_most_eight_headers_and_four_kilobytes_per_value()
    {
        HeaderInput Header(int i, int length = 16) => new(null, $"X-H{i}", "", new string('v', length));

        Assert.Equal(8, FetchSites.Normalise(Input("example.com", null, [.. Enumerable.Range(0, 8).Select(i => Header(i))])).Headers.Count);
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null, [.. Enumerable.Range(0, 9).Select(i => Header(i))])));
        Assert.Equal(4096, FetchSites.Normalise(Input("example.com", null, Header(0, 4096))).Headers[0].Value!.Length);
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null, Header(0, 4097))));
    }

    [Fact]
    public void A_header_name_twice_in_a_site_is_refused()
    {
        Assert.Throws<InvalidSiteException>(() => FetchSites.Normalise(Input("example.com", null,
            new HeaderInput(null, "Authorization", "Bearer", "value-1234"), new HeaderInput(null, "authorization", "Bearer", "value-5678"))));
    }

    [Fact]
    public void A_header_is_sent_as_name_prefix_and_value_and_shows_only_its_last_four()
    {
        var bearer = new SiteHeader("h1", "Authorization", "Bearer", Token);
        var bare = new SiteHeader("h2", "xi-api-key", "", "sk_0123456789");

        Assert.Equal($"Bearer {Token}", bearer.Sent);
        Assert.Equal("sk_0123456789", bare.Sent);
        Assert.Equal(new Kumbu.Core.Curl.FetchHeader("Authorization", "Bearer", "3f2a"), bearer.Masked);
        Assert.DoesNotContain(Token, bearer.ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain(Token, new HeaderInput("h1", "Authorization", "Bearer", Token).ToString(), StringComparison.Ordinal);
        Assert.DoesNotContain(Token, new Kumbu.Server.Api.FetchHeaderRequest("Authorization", "Bearer", Token, "h1").ToString(), StringComparison.Ordinal);
        Assert.Equal("", new SiteHeader("h3", "X-Pin", "", "1234567").Masked.LastFour);
    }

    // ---- Kept sealed ----

    [Fact]
    public async Task Sites_are_kept_sealed_under_her_fetch_key_hosts_and_keys_alike()
    {
        var sites = await WithUserAsync();

        var site = await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com", "/api/", new HeaderInput(null, "Authorization", "Bearer", Token)) with { Label = "Grafana" }, Ct);

        var read = await sites.ReadAsync("u1", _fetchKey, Ct);
        Assert.False(read.Unopenable);
        var kept = Assert.Single(read.Sites);
        Assert.Equal((site.Id, "Grafana", "grafana.example.com", "/api/", Token), (kept.Id, kept.Label, kept.Hosts[0], kept.Prefixes[0], kept.Headers[0].Value));
        var stored = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.FetchSitesSealed).FirstAsync(Ct);
        Assert.NotNull(stored);
        var text = Encoding.Latin1.GetString(stored);
        Assert.DoesNotContain(Token, text, StringComparison.Ordinal);
        Assert.DoesNotContain("grafana", text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_match_carries_the_headers_to_send()
    {
        var sites = await WithUserAsync();
        await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com", null, new HeaderInput(null, "Authorization", "Bearer", Token)), Ct);

        var read = (await sites.ReadAsync("u1", _fetchKey, Ct)).Sites;

        Assert.Equal($"Bearer {Token}", Assert.Single(FetchSites.Match(read, new Uri("https://grafana.example.com/api/x"))!.Headers).Sent);
        Assert.Null(FetchSites.Match(read, new Uri("https://elsewhere.example.com/")));
    }

    [Fact]
    public async Task Another_users_sites_do_not_open_as_hers()
    {
        var sites = await WithUserAsync();
        await WithUserAsync("u2");
        await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com"), Ct);
        var users = _db.GetCollection<UserDocument>("users");
        var hers = await users.Find(u => u.Id == "u1").Project(u => u.FetchSitesSealed).FirstAsync(Ct);

        await users.UpdateOneAsync(u => u.Id == "u2", Builders<UserDocument>.Update.Set(u => u.FetchSitesSealed, hers), cancellationToken: Ct);

        Assert.True((await sites.ReadAsync("u2", _fetchKey, Ct)).Unopenable);
    }

    [Fact]
    public async Task Without_a_fetch_key_her_sites_are_locked_and_the_curl_key_opens_none_of_them()
    {
        var sites = await WithUserAsync();
        await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com", null, new HeaderInput(null, "Authorization", "Bearer", Token)), Ct);

        var locked = await sites.ReadAsync("u1", null, Ct);

        Assert.True(locked.Locked);
        Assert.Empty(locked.Sites);
        var stored = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.FetchSitesSealed).FirstAsync(Ct);
        Assert.ThrowsAny<CryptographicException>(() => VaultCrypto.Open(CurlKey.Derive(Convert.FromBase64String(_curlKey), "u1"), stored!, "fetch-sites:u1"));
    }

    [Fact]
    public async Task Under_another_fetch_key_the_sites_are_unopenable_match_nothing_and_are_replaced_by_new_ones()
    {
        var log = new CapturedLog();
        await WithUserAsync();
        var sites = Sites(log: new LoggerFactory([log]).CreateLogger<FetchSites>());
        await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com", null, new HeaderInput(null, "Authorization", "Bearer", Token)), Ct);
        var other = VaultCrypto.NewKey();

        var read = await sites.ReadAsync("u1", other, Ct);

        Assert.True(read.Unopenable);
        Assert.Empty(read.Sites);
        Assert.Contains(log.Lines, l => l.Contains("u1", StringComparison.Ordinal));
        Assert.False(await sites.RemoveAsync("u1", other, "anything", Ct));

        await sites.AddAsync("u1", other, Input("data.example.org"), Ct);

        var after = await sites.ReadAsync("u1", other, Ct);
        Assert.False(after.Unopenable);
        Assert.Equal("data.example.org", Assert.Single(after.Sites).Hosts[0]);
    }

    // ---- The preview's sites (fetch keys at rest design §4) ----

    /// <summary>Her sites as the 0.8.0 preview sealed them, under her key from the curl key.</summary>
    private async Task SeedPreviewAsync(string userId, string curlKey, params Site[] sites) =>
        await _db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == userId,
            Builders<UserDocument>.Update.Set(u => u.PreviewFetchSites, VaultCrypto.Seal(CurlKey.Derive(Convert.FromBase64String(curlKey), userId), JsonSerializer.SerializeToUtf8Bytes(sites), $"fetch-sites:{userId}")),
            cancellationToken: Ct);

    private static Site Keyed(string id, string host) => new(id, [host], [], null, DateTime.UnixEpoch, [new SiteHeader("h1", "Authorization", "Bearer", Token)]);

    [Fact]
    public async Task The_previews_sites_are_read_by_anyone_until_they_move()
    {
        var sites = await WithUserAsync();
        await SeedPreviewAsync("u1", _curlKey, Keyed("s1", "grafana.example.com"));

        Assert.Equal(Token, Assert.Single((await sites.ReadAsync("u1", null, Ct)).Sites).Headers[0].Value);
        Assert.Equal("s1", Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites).Id);
    }

    [Fact]
    public async Task Moving_seals_the_previews_sites_under_her_fetch_key_and_removes_them()
    {
        var sites = await WithUserAsync();
        await SeedPreviewAsync("u1", _curlKey, Keyed("s1", "grafana.example.com"));

        Assert.True(await sites.MoveAsync("u1", _fetchKey, Ct));

        var user = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").FirstAsync(Ct);
        Assert.Null(user.PreviewFetchSites);
        Assert.NotNull(user.FetchSitesSealed);
        Assert.Equal(Token, Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites).Headers[0].Value);
        Assert.True((await sites.ReadAsync("u1", null, Ct)).Locked);
        Assert.False(await sites.MoveAsync("u1", _fetchKey, Ct));
    }

    [Fact]
    public async Task A_change_to_the_previews_sites_writes_them_under_her_fetch_key()
    {
        var sites = await WithUserAsync();
        await SeedPreviewAsync("u1", _curlKey, Keyed("s1", "grafana.example.com"));

        await sites.AddAsync("u1", _fetchKey, Input("data.example.org"), Ct);

        var user = await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").FirstAsync(Ct);
        Assert.Null(user.PreviewFetchSites);
        Assert.Equal(["s1", null], (await sites.ReadAsync("u1", _fetchKey, Ct)).Sites.Select(s => s.Id == "s1" ? "s1" : null));
    }

    [Fact]
    public async Task The_previews_sites_under_another_curl_key_are_unopenable_and_stay_where_they_are()
    {
        var sites = await WithUserAsync();
        await SeedPreviewAsync("u1", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)), Keyed("s1", "grafana.example.com"));

        Assert.True((await sites.ReadAsync("u1", null, Ct)).Unopenable);
        Assert.False(await sites.MoveAsync("u1", _fetchKey, Ct));
        Assert.NotNull(await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.PreviewFetchSites).FirstAsync(Ct));
    }

    [Fact]
    public async Task A_new_host_asks_for_every_kept_value_at_once()
    {
        var sites = await WithUserAsync();
        var site = await sites.AddAsync("u1", _fetchKey, Input("api.example.com", null,
            new HeaderInput(null, "Authorization", "Bearer", Token), new HeaderInput(null, "X-Org-Id", "", "org-00001")), Ct);

        var asked = await Assert.ThrowsAsync<InvalidSiteException>(() => sites.EditAsync("u1", _fetchKey, site.Id, Input("api.example.com api2.example.com", null,
            new HeaderInput(site.Headers[0].Id, "Authorization", "Bearer", null), new HeaderInput(site.Headers[1].Id, "X-Org-Id", "", null)), Ct));

        Assert.Equal("Enter the values of Authorization and X-Org-Id again to send them to a new host.", asked.Message);
        Assert.Equal(InvalidSiteException.ValuesAgain, asked.Code);
    }

    [Fact]
    public async Task Editing_keeps_a_value_not_sent_again_and_replaces_one_that_is()
    {
        var sites = await WithUserAsync();
        var site = await sites.AddAsync("u1", _fetchKey, Input("api.example.com", null,
            new HeaderInput(null, "Authorization", "Bearer", Token), new HeaderInput(null, "X-Team", "", "team-0001")), Ct);
        var (auth, team) = (site.Headers[0].Id, site.Headers[1].Id);

        var edited = await sites.EditAsync("u1", _fetchKey, site.Id, Input("api.example.com", "/v2/",
            new HeaderInput(auth, "X-Auth", "Token", null), new HeaderInput(team, "X-Team", "", "team-0002")), Ct);

        Assert.NotNull(edited);
        var kept = Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites);
        Assert.Equal(site.CreatedAt, kept.CreatedAt);
        Assert.Equal(["/v2/"], kept.Prefixes);
        Assert.Equal(("X-Auth", "Token", Token), (kept.Headers[0].Name, kept.Headers[0].Prefix, kept.Headers[0].Value));
        Assert.Equal("team-0002", kept.Headers[1].Value);
    }

    [Fact]
    public async Task A_kept_value_goes_to_no_host_it_wasnt_entered_for()
    {
        var sites = await WithUserAsync();
        var site = await sites.AddAsync("u1", _fetchKey, Input("grafana.example.com grafana2.example.com", null, new HeaderInput(null, "Authorization", "Bearer", Token)), Ct);
        var auth = site.Headers[0].Id;

        var moved = await Assert.ThrowsAsync<InvalidSiteException>(() =>
            sites.EditAsync("u1", _fetchKey, site.Id, Input("grafana.example.com attacker.example", null, new HeaderInput(auth, "Authorization", "Bearer", null)), Ct));
        await Assert.ThrowsAsync<InvalidSiteException>(() =>
            sites.EditAsync("u1", _fetchKey, site.Id, Input("grafana.example.com:8443", null, new HeaderInput(auth, "Authorization", "Bearer", null)), Ct));
        await Assert.ThrowsAsync<InvalidSiteException>(() =>
            sites.EditAsync("u1", _fetchKey, site.Id, Input("*.example.com", null, new HeaderInput(auth, "Authorization", "Bearer", null)), Ct));

        Assert.DoesNotContain(Token, moved.Message, StringComparison.Ordinal);
        Assert.Equal(["grafana.example.com", "grafana2.example.com"], Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites).Hosts);

        Assert.NotNull(await sites.EditAsync("u1", _fetchKey, site.Id, Input("grafana.example.com", null, new HeaderInput(auth, "Authorization", "Bearer", null)), Ct));
        var narrowed = Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites);
        Assert.Equal(["grafana.example.com"], narrowed.Hosts);
        Assert.Equal(Token, narrowed.Headers[0].Value);

        Assert.NotNull(await sites.EditAsync("u1", _fetchKey, site.Id, Input("grafana.example.com attacker.example", null, new HeaderInput(auth, "Authorization", "Bearer", "a-new-value-0001")), Ct));
        Assert.Equal("a-new-value-0001", Assert.Single((await sites.ReadAsync("u1", _fetchKey, Ct)).Sites).Headers[0].Value);
    }

    [Fact]
    public async Task The_sites_document_stays_under_256_kilobytes()
    {
        var sites = await WithUserAsync();
        HeaderInput[] Full() => [.. Enumerable.Range(0, 8).Select(i => new HeaderInput(null, $"X-H{i}", "", new string('v', 4096)))];

        var added = 0;
        var e = await Assert.ThrowsAsync<InvalidSiteException>(async () =>
        {
            for (; added < 10; added++) await sites.AddAsync("u1", _fetchKey, Input($"h{added}.example.com", null, Full()), Ct);
        });

        Assert.InRange(added, 6, 7);
        Assert.Equal(added, (await sites.ReadAsync("u1", _fetchKey, Ct)).Sites.Count);
        Assert.Contains("too large", e.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_header_without_a_value_needs_one_it_had()
    {
        var sites = await WithUserAsync();
        var site = await sites.AddAsync("u1", _fetchKey, Input("api.example.com"), Ct);

        await Assert.ThrowsAsync<InvalidSiteException>(() => sites.AddAsync("u1", _fetchKey, Input("b.example.com", null, new HeaderInput(null, "Authorization", "Bearer", null)), Ct));
        await Assert.ThrowsAsync<InvalidSiteException>(() => sites.EditAsync("u1", _fetchKey, site.Id, Input("api.example.com", null, new HeaderInput("unknown", "Authorization", "Bearer", null)), Ct));
    }

    [Fact]
    public async Task A_host_and_prefix_another_site_has_is_refused()
    {
        var sites = await WithUserAsync();
        var first = await sites.AddAsync("u1", _fetchKey, Input("api.example.com", "/v1/"), Ct);
        await sites.AddAsync("u1", _fetchKey, Input("api.example.com", "/v2/"), Ct);

        await Assert.ThrowsAsync<InvalidSiteException>(() => sites.AddAsync("u1", _fetchKey, Input("API.example.com", "/v1/"), Ct));
        await Assert.ThrowsAsync<InvalidSiteException>(() => sites.EditAsync("u1", _fetchKey, first.Id, Input("api.example.com", "/v2/"), Ct));
        Assert.NotNull(await sites.EditAsync("u1", _fetchKey, first.Id, Input("api.example.com", "/v1/ /v3/"), Ct));
        Assert.NotNull(await sites.AddAsync("u1", _fetchKey, Input("api.example.com"), Ct));
    }

    [Fact]
    public async Task Removing_a_site_removes_it_and_the_last_one_the_document()
    {
        var sites = await WithUserAsync();
        var a = await sites.AddAsync("u1", _fetchKey, Input("a.example.com"), Ct);
        var b = await sites.AddAsync("u1", _fetchKey, Input("b.example.com"), Ct);

        Assert.True(await sites.RemoveAsync("u1", _fetchKey, a.Id, Ct));
        Assert.False(await sites.RemoveAsync("u1", _fetchKey, a.Id, Ct));
        Assert.Equal([b.Id], (await sites.ReadAsync("u1", _fetchKey, Ct)).Sites.Select(s => s.Id));
        Assert.True(await sites.RemoveAsync("u1", _fetchKey, b.Id, Ct));
        Assert.Null(await _db.GetCollection<UserDocument>("users").Find(u => u.Id == "u1").Project(u => u.FetchSitesSealed).FirstAsync(Ct));
    }

    [Fact]
    public async Task Any_host_counts_only_where_the_server_offers_it()
    {
        var offered = await WithUserAsync(anyHost: true);
        var notOffered = Sites(anyHost: false);

        await offered.SetAnyHostAsync("u1", true, Ct);

        Assert.True((await offered.ReadAsync("u1", _fetchKey, Ct)).AnyHost);
        Assert.False((await notOffered.ReadAsync("u1", _fetchKey, Ct)).AnyHost);
        await offered.SetAnyHostAsync("u1", false, Ct);
        Assert.False((await offered.ReadAsync("u1", _fetchKey, Ct)).AnyHost);
    }

    [Fact]
    public async Task Two_writes_at_once_both_land()
    {
        var sites = await WithUserAsync();

        await Task.WhenAll(Enumerable.Range(0, 6).Select(i => sites.AddAsync("u1", _fetchKey, Input($"h{i}.example.com"), Ct)));

        Assert.Equal(6, (await sites.ReadAsync("u1", _fetchKey, Ct)).Sites.Count);
    }
}
