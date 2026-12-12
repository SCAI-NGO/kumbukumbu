// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Curl;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Curl;

/// <summary>
/// The fetch log (named sources and curl design §7) as the server keeps it: an entry for every fetch tried, refusals
/// included, never the URL's query string; visibility by role; the usage per site in the sites' answer; the TTL index;
/// redaction when an account is deleted; <c>curl log</c> and the vault's fetch log route. The fetches here are refused
/// before any connection (no site, or a site on <c>localhost</c>, which isn't public), so no test reaches the network.
/// </summary>
[Collection("app")]
public sealed class FetchLogTests(KumbuAppFactory app) : IAsyncDisposable
{
    /// <summary>What the query strings below carry: it must be nowhere in the log.</summary>
    private const string Secret = "hunter2-in-the-query";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api(bool curl = true)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private IMongoCollection<FetchDocument> Fetches => app.Database.GetCollection<FetchDocument>(FetchLog.CollectionName);

    private async Task<List<FetchDocument>> EntriesOfAsync(User user) =>
        await Fetches.Find(d => d.User == user.Id).SortBy(d => d.Id).ToListAsync(Ct);

    /// <summary>An agent key of <paramref name="user"/> for <paramref name="vaultIds"/> (her own or shared with her), allowed
    /// to fetch unless <paramref name="mayFetch"/> is false.</summary>
    private static async Task<string> KeyAsync(RestClient user, string name, bool mayFetch, params string[] vaultIds)
    {
        // As the endpoint that makes a key does: its public key pinned with her fetch key (ADR 0155).
        var (key, _) = await user.Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, name, vaultIds.ToDictionary(v => v, _ => KeyRight.Write), Ct, mayFetch: mayFetch,
            fetchKey: await user.Api.Services.GetRequiredService<Kumbu.Server.Curl.FetchKeys>().EnsureAsync(user.User.Id, user.UserKey, Ct));
        // Trusted, so the agent writes into the shared vault as before (ADR 0171): this test is about something else.
        await Sharing.Share.TrustAgentsAsync(user.Api.Services, user.User.Id, vaultIds);
        return key;
    }

    private static async Task AllowAsync(RestClient user, string host)
    {
        using var added = await user.SendAsync(HttpMethod.Post, "/api/account/fetch-sites", new { hosts = new[] { host } });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
    }

    private static async Task<string> ShAsync(RestClient user, string key, string command) => (await user.ShAsync(command, key)).Text;

    private static string[] Lines(string text) => text.Split('\n', StringSplitOptions.RemoveEmptyEntries);

    /// <summary>A session of <paramref name="user"/> as a request has it, for what no route or command reaches directly.</summary>
    private static RequestCaller Session(RestClient user) =>
        RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, user.Api.Services.GetRequiredService<VaultCatalog>());

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var parsed) ? parsed : throw new ArgumentException(path);

    [Fact]
    public async Task Every_fetch_tried_is_an_entry_with_its_code_refusals_included()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        var blocked = await KeyAsync(ann, "blocked", mayFetch: false, vaultId);
        var agent = await KeyAsync(ann, "agent", mayFetch: true, vaultId);
        await AllowAsync(ann, "localhost");

        await ShAsync(ann, blocked, $"curl 'https://data.example/d/abc?token={Secret}' -o /Arbeit/abc.csv");
        await ShAsync(ann, agent, $"curl 'https://data.example/d/abc?token={Secret}' -o /Arbeit/abc.csv");
        await ShAsync(ann, agent, $"curl 'https://localhost/api/x?token={Secret}' -o /Arbeit/x.csv");

        var entries = await EntriesOfAsync(ann.User);
        Assert.Equal([FetchRefusals.NotPermitted, FetchRefusals.NotAllowed, FetchRefusals.NotPublic], entries.Select(e => e.Status));
        Assert.All(entries, e =>
        {
            Assert.Equal(vaultId, e.Vault);
            Assert.Equal("agent", e.Credential!.Kind);
            Assert.NotNull(e.Credential.Id);
            Assert.Equal(0, e.Bytes);
            Assert.False(e.Redacted);
        });
        // Only the fetch that matched a site of hers names it.
        Assert.Null(entries[0].Site);
        Assert.Null(entries[1].Site);
        Assert.NotNull(entries[2].Site);

        var list = Lines(await ShAsync(ann, agent, "curl log --list"));
        Assert.Equal(3, list.Length);
        Assert.Contains($"  {ann.Username}  agent  not_public  0 B  ", list[0], StringComparison.Ordinal);
        Assert.EndsWith("localhost/api/x → /Arbeit/x.csv", list[0], StringComparison.Ordinal);
        Assert.Contains($"  {ann.Username}  agent  not_allowed  ", list[1], StringComparison.Ordinal);
        Assert.Contains($"  {ann.Username}  blocked  not_permitted  ", list[2], StringComparison.Ordinal);
        Assert.EndsWith("data.example/d/abc → /Arbeit/abc.csv", list[2], StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_query_string_is_kept_neither_in_the_clear_nor_sealed()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        var agent = await KeyAsync(ann, "agent", mayFetch: true, vaultId);

        await ShAsync(ann, agent, $"curl 'https://data.example/d/abc?token={Secret}' -o /Arbeit/abc.csv");
        // Without a target the entry has no vault, and is sealed under her key from the curl key.
        await ShAsync(ann, agent, $"curl 'https://data.example/d/abc?token={Secret}'");

        var raw = await app.Database.GetCollection<BsonDocument>(FetchLog.CollectionName).Find(new BsonDocument("user", ann.User.Id)).ToListAsync(Ct);
        Assert.Equal(2, raw.Count);
        Assert.All(raw, d => Assert.DoesNotContain(Secret, d.ToJson(), StringComparison.Ordinal));
        var access = (await api.Services.GetRequiredService<VaultCatalog>().OpenForUserAsync(ann.User.Id, ann.UserKey, Ct)).Single(a => a.Id == vaultId);
        var key = api.Services.GetRequiredService<CurlKey>();
        foreach (var doc in await EntriesOfAsync(ann.User))
        {
            var details = doc.Vault is null
                ? Kumbu.Core.Crypto.VaultCrypto.Open(key.ForLog(ann.User.Id), doc.Details!, FetchLog.Aad(FetchLog.DetailsContext, doc))
                : access.Vault.OpenFetchLog(doc.Details!, FetchLog.Aad(FetchLog.DetailsContext, doc));
            var text = Encoding.UTF8.GetString(details);
            Assert.Contains("/d/abc", text, StringComparison.Ordinal);
            Assert.DoesNotContain(Secret, text, StringComparison.Ordinal);
            Assert.DoesNotContain("token", text, StringComparison.Ordinal);
        }

        var log = await ShAsync(ann, agent, "curl log --list");
        Assert.DoesNotContain(Secret, log, StringComparison.Ordinal);
        Assert.DoesNotContain("?", log, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_owner_and_maintainers_see_every_entry_of_the_vault_a_member_only_her_own()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        var cara = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        await ann.ShareWithAsync(bob, "Work", MemberRole.Maintain, label: "Bob");
        await ann.ShareWithAsync(cara, "Team", MemberRole.Write, label: "Cara");
        var annKey = await KeyAsync(ann, "claude", mayFetch: true, vaultId);
        var bobKey = await KeyAsync(bob, "bobs agent", mayFetch: true, vaultId);
        var caraKey = await KeyAsync(cara, "caras agent", mayFetch: true, vaultId);

        await ShAsync(ann, annKey, "curl https://data.example/a -o /Arbeit/a.csv");
        await ShAsync(bob, bobKey, "curl https://data.example/b -o /Work/b.csv");
        await ShAsync(cara, caraKey, "curl https://data.example/c -o /Team/c.csv");
        // Hers without a vault, which only she sees.
        await ShAsync(cara, caraKey, "curl https://data.example/own");

        var annSees = Lines(await ShAsync(ann, annKey, "curl log --list"));
        Assert.Equal(3, annSees.Length);
        Assert.Contains("  Cara  caras agent  not_allowed  ", annSees[0], StringComparison.Ordinal);
        Assert.EndsWith("data.example/c → /Arbeit/c.csv", annSees[0], StringComparison.Ordinal);
        Assert.Contains("  Bob  bobs agent  not_allowed  ", annSees[1], StringComparison.Ordinal);
        Assert.Contains($"  {ann.Username}  claude  not_allowed  ", annSees[2], StringComparison.Ordinal);

        // A maintainer sees all of them under her name for the vault; the owner by display name, another member as no one in particular.
        var bobSees = Lines(await ShAsync(bob, bobKey, "curl log Work --list"));
        Assert.Equal(3, bobSees.Length);
        Assert.Contains("  another user  -  not_allowed  ", bobSees[0], StringComparison.Ordinal);
        Assert.EndsWith("data.example/c → /Work/c.csv", bobSees[0], StringComparison.Ordinal);
        Assert.Contains($"  {bob.Username}  bobs agent  not_allowed  ", bobSees[1], StringComparison.Ordinal);
        Assert.Contains($"  \"{ann.User.Display}\"  claude  not_allowed  ", bobSees[2], StringComparison.Ordinal);

        var caraSees = Lines(await ShAsync(cara, caraKey, "curl log --list"));
        Assert.Equal(2, caraSees.Length);
        Assert.EndsWith("data.example/own", caraSees[0], StringComparison.Ordinal);
        Assert.EndsWith("data.example/c → /Team/c.csv", caraSees[1], StringComparison.Ordinal);
        Assert.Single(Lines(await ShAsync(cara, caraKey, "curl log Team --list")));
        Assert.Equal("curl: no fetches you can see", await ShAsync(ann, annKey, "curl log Nowhere --list"));
    }

    [Fact]
    public async Task The_sites_answer_counts_her_own_fetches_of_each_site_over_every_vault()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var other = await api.Services.GetRequiredService<VaultCatalog>().CreateForUserAsync("Privat", ann.User.Id, ann.UserKey, Ct);
        var agent = await KeyAsync(ann, "agent", mayFetch: true, await ann.VaultIdAsync(), other.Id);
        await AllowAsync(ann, "localhost");
        await AllowAsync(ann, "unused.example");
        var bob = await RestClient.NewAsync(api);
        await AllowAsync(bob, "localhost");
        var bobKey = await KeyAsync(bob, "agent", mayFetch: true, await bob.VaultIdAsync());

        await ShAsync(ann, agent, "curl https://localhost/a -o /Arbeit/a.csv");
        await ShAsync(ann, agent, "curl https://localhost/b -o /Privat/b.csv");
        await ShAsync(ann, agent, "curl https://localhost/c");
        await ShAsync(ann, agent, "curl https://elsewhere.example/d");
        await ShAsync(bob, bobKey, "curl https://localhost/e -o /Arbeit/e.csv");

        using var response = await ann.GetAsync("/api/account/fetch-sites");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var sites = (await RestClient.JsonAsync(response))["sites"]!.AsArray();
        Assert.Equal(3, sites.Single(s => s!["hosts"]![0]!.GetValue<string>() == "localhost")!["uses"]!.GetValue<int>());
        Assert.Equal(0, sites.Single(s => s!["hosts"]![0]!.GetValue<string>() == "unused.example")!["uses"]!.GetValue<int>());
    }

    [Fact]
    public async Task The_sites_answer_says_her_fetches_of_the_last_7_days_and_the_last_one_s_app_and_vault()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var agent = await KeyAsync(ann, "claude", mayFetch: true, await ann.VaultIdAsync());
        await AllowAsync(ann, "localhost");
        var bob = await RestClient.NewAsync(api);
        await AllowAsync(bob, "localhost");
        var bobKey = await KeyAsync(bob, "bobs agent", mayFetch: true, await bob.VaultIdAsync());

        await ShAsync(ann, agent, "curl https://localhost/old -o /Arbeit/old.csv");
        await ShAsync(ann, agent, "curl https://localhost/a -o /Arbeit/a.csv");
        await ShAsync(ann, agent, "curl https://localhost/b -o /Arbeit/b.csv");
        await ShAsync(bob, bobKey, "curl https://localhost/e -o /Arbeit/e.csv");
        var old = (await EntriesOfAsync(ann.User))[0];
        await Fetches.UpdateOneAsync(d => d.Id == old.Id, Builders<FetchDocument>.Update.Set(d => d.At, DateTime.UtcNow.AddDays(-10)), cancellationToken: Ct);

        var site = await SiteAsync(ann, "localhost");
        Assert.Equal(3, site["uses"]!.GetValue<int>());
        Assert.Equal(2, site["recentUses"]!.GetValue<int>());
        Assert.Equal("claude", site["lastApp"]!.GetValue<string>());
        Assert.Equal("Arbeit", site["lastVault"]!.GetValue<string>());

        // The last without a vault: in none.
        await ShAsync(ann, agent, "curl https://localhost/c");
        site = await SiteAsync(ann, "localhost");
        Assert.Equal(3, site["recentUses"]!.GetValue<int>());
        Assert.Equal("claude", site["lastApp"]!.GetValue<string>());
        Assert.Null(site["lastVault"]);
    }

    [Fact]
    public async Task The_sites_answer_names_no_vault_she_can_no_longer_see()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        var teamId = await bob.VaultIdAsync();
        await bob.ShareWithAsync(ann, "Team", MemberRole.Write, label: "Ann");
        var agent = await KeyAsync(ann, "claude", mayFetch: true, teamId);
        await AllowAsync(ann, "localhost");

        await ShAsync(ann, agent, "curl https://localhost/t -o /Team/t.csv");
        Assert.Equal("Team", (await SiteAsync(ann, "localhost"))["lastVault"]!.GetValue<string>());
        await api.Services.GetRequiredService<Memberships>().LeaveAsync(ann.User.Id, await Share.MembershipOfAsync(app.Database, ann, teamId), Ct);

        var site = await SiteAsync(ann, "localhost");
        Assert.Equal(1, site["recentUses"]!.GetValue<int>());
        Assert.Null(site["lastVault"]);
        Assert.Null(site["lastApp"]);
    }

    /// <summary>The site of <paramref name="user"/>'s whose first host is <paramref name="host"/>, as the sites' answer gives it.</summary>
    private static async Task<System.Text.Json.Nodes.JsonNode> SiteAsync(RestClient user, string host)
    {
        using var response = await user.GetAsync("/api/account/fetch-sites");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await RestClient.JsonAsync(response))["sites"]!.AsArray().Single(s => s!["hosts"]![0]!.GetValue<string>() == host)!;
    }

    [Fact]
    public async Task Entries_go_after_90_days_by_a_ttl_index()
    {
        var api = Api();
        await api.Services.GetRequiredService<FetchLog>().EnsureReadyAsync(Ct);

        var indexes = await (await app.Database.GetCollection<BsonDocument>(FetchLog.CollectionName).Indexes.ListAsync(Ct)).ToListAsync(Ct);
        var ttl = Assert.Single(indexes, i => i.Contains("expireAfterSeconds"));
        Assert.Equal(new BsonDocument("at", 1), ttl["key"].AsBsonDocument);
        Assert.Equal(90 * 24 * 60 * 60, ttl["expireAfterSeconds"].ToInt64());
    }

    [Fact]
    public async Task The_usage_of_sites_reads_an_index_of_person_site_and_time_and_the_old_one_goes()
    {
        var api = Api();
        var indexes = app.Database.GetCollection<BsonDocument>(FetchLog.CollectionName).Indexes;
        await indexes.CreateOneAsync(new CreateIndexModel<BsonDocument>(new BsonDocument { { "user", 1 }, { "site", 1 } }), cancellationToken: Ct);
        await api.Services.GetRequiredService<FetchLog>().EnsureReadyAsync(Ct);

        var keys = (await (await indexes.ListAsync(Ct)).ToListAsync(Ct)).Select(i => i["key"].AsBsonDocument).ToList();
        Assert.Contains(new BsonDocument { { "user", 1 }, { "site", 1 }, { "at", -1 } }, keys);
        Assert.DoesNotContain(new BsonDocument { { "user", 1 }, { "site", 1 } }, keys);
    }

    [Fact]
    public async Task A_deleted_member_shows_as_deleted_user_and_the_counts_stay()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        await ann.ShareWithAsync(bob, "Work", MemberRole.Write, label: "Bob");
        var annKey = await KeyAsync(ann, "claude", mayFetch: true, vaultId);
        var bobKey = await KeyAsync(bob, "bobs agent", mayFetch: true, vaultId, await bob.VaultIdAsync());
        await ShAsync(bob, bobKey, "curl https://data.example/b -o /Work/b.csv");
        await ShAsync(bob, bobKey, "curl https://data.example/b -o /Work/b.csv");
        await ShAsync(bob, bobKey, "curl https://data.example/own -o /Arbeit/own.csv");
        await ShAsync(bob, bobKey, "curl https://data.example/none");
        var bobsVault = await bob.VaultIdAsync();
        var ids = (await EntriesOfAsync(bob.User)).Select(e => e.Id).ToList();
        Assert.Equal(4, ids.Count);
        var before = await ShAsync(ann, annKey, "curl log");

        Assert.True(await api.Services.GetRequiredService<Deletion>().DeleteOwnAccountAsync(bob.User, bob.UserKey, RestClient.Password, bob.Username, Ct));

        Assert.Empty(await EntriesOfAsync(bob.User));
        var kept = await Fetches.Find(Builders<FetchDocument>.Filter.In(d => d.Id, ids)).ToListAsync(Ct);
        // Those of his own vault went with it, and the one without a vault (audit 0.8.0, L8-13); the others stay, without him.
        Assert.Equal(2, kept.Count);
        Assert.DoesNotContain(kept, d => d.Vault == bobsVault);
        Assert.DoesNotContain(kept, d => d.Vault == null);
        Assert.All(kept, d =>
        {
            Assert.True(d.Redacted);
            Assert.Null(d.User);
            Assert.Null(d.Credential);
            Assert.Null(d.App);
        });
        var raw = await app.Database.GetCollection<BsonDocument>(FetchLog.CollectionName).Find(Builders<BsonDocument>.Filter.In("_id", ids)).ToListAsync(Ct);
        Assert.All(raw, d => Assert.DoesNotContain(bob.User.Id, d.ToJson(), StringComparison.Ordinal));

        var after = Lines(await ShAsync(ann, annKey, "curl log"));
        Assert.Equal(Lines(before).Length, after.Length);
        Assert.Matches(@"^2\s+deleted user\s+-\s+\(a URL\)\s+", after[1]);
        var list = Lines(await ShAsync(ann, annKey, "curl log --list"));
        Assert.Equal(2, list.Length);
        Assert.All(list, l => Assert.Contains("  deleted user  -  not_allowed  ", l, StringComparison.Ordinal));
        Assert.All(list, l => Assert.EndsWith("data.example/b → /Arbeit/b.csv", l, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_deleted_member_s_entries_keep_only_details_their_vault_opens()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        await ann.ShareWithAsync(bob, "Work", MemberRole.Write, label: "Bob");
        var log = api.Services.GetRequiredService<FetchLog>();
        var refused = FetchResult.Refused(FetchRefusals.NotAllowed, "no");
        await log.RecordAsync(Session(bob), new FetchRequest(new Uri("https://data.example/vault"), null, P("/Work/a.csv")), refused, null, TimeSpan.Zero, Ct);
        await log.RecordAsync(Session(bob), new FetchRequest(new Uri("https://data.example/his"), null, P("/Work/b.csv")), refused, null, TimeSpan.Zero, Ct);
        var (underVault, underHis) = (await EntriesOfAsync(bob.User)) switch { [var a, var b] => (a, b), var other => throw new InvalidOperationException($"{other.Count} entries") };
        // As if logged while the vault was re-keyed: sealed under his key, which goes with him.
        await Fetches.UpdateOneAsync(d => d.Id == underHis.Id, Builders<FetchDocument>.Update.Set(d => d.UserSealed, true), cancellationToken: Ct);

        Assert.True(await api.Services.GetRequiredService<Deletion>().DeleteOwnAccountAsync(bob.User, bob.UserKey, RestClient.Password, bob.Username, Ct));

        Assert.NotNull((await Fetches.Find(d => d.Id == underVault.Id).SingleAsync(Ct)).Details);
        Assert.Null((await Fetches.Find(d => d.Id == underHis.Id).SingleAsync(Ct)).Details);
    }

    [Fact]
    public async Task Curl_log_counts_by_person_app_and_source_and_lists_at_most_200()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var log = api.Services.GetRequiredService<FetchLog>();
        var session = Session(ann);
        var answer = FetchResult.Answer(200, "OK", "a,b\n1,2\n"u8.ToArray(), "text/csv", "text/plain");
        for (var i = 0; i < 203; i++)
        {
            await log.RecordAsync(session, new FetchRequest(new Uri($"https://data.example/q?n={i}"), null, P("/Arbeit/data.csv")), answer, null, TimeSpan.FromMilliseconds(400), Ct);
        }

        await log.RecordAsync(
            session, new FetchRequest(new Uri("https://grafana.example/api/ds/query?from=now-1h"), P("/Arbeit/Sources/heating.md"), P("/Arbeit/heating.csv")), answer, null,
            TimeSpan.FromMilliseconds(400), Ct);
        var agent = await KeyAsync(ann, "agent", mayFetch: true, await ann.VaultIdAsync());

        var summary = Lines(await ShAsync(ann, agent, "curl log Arbeit"));
        Assert.Matches(@"^count\s+person\s+app\s+source\s+last$", summary[0]);
        Assert.Matches($@"^1\s+{ann.Username}\s+web app\s+/Arbeit/Sources/heating\.md\s+\d{{4}}-", summary[1]);
        Assert.Matches($@"^203\s+{ann.Username}\s+web app\s+\(a URL\)\s+\d{{4}}-", summary[2]);
        Assert.Equal(3, summary.Length);

        // Counted in a pipeline: the shell's answer to the agent is cut long before 200 lines of this width.
        Assert.Equal("200", (await ShAsync(ann, agent, "curl log --list | wc -l")).Trim());
        var list = Lines(await ShAsync(ann, agent, "curl log --list | head -1"));
        Assert.EndsWith(
            "  web app  200  8 B  0.4 s  /Arbeit/Sources/heating.md  grafana.example/api/ds/query → /Arbeit/heating.csv  text/csv (sniffed text/plain)", list[0], StringComparison.Ordinal);
        Assert.Single(Lines(await ShAsync(ann, agent, "curl log --list --source /Arbeit/Sources/heating.md")));
        Assert.Equal(200, (await log.ListAsync(session, new FetchLogQuery(null, null, null), 1000, Ct)).Count);
    }

    [Fact]
    public async Task A_re_keyed_vault_keeps_its_entries_readable()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var log = api.Services.GetRequiredService<FetchLog>();
        await log.RecordAsync(
            Session(ann), new FetchRequest(new Uri("https://data.example/a"), null, P("/Arbeit/a.csv")), FetchResult.Refused(FetchRefusals.NotAllowed, "no"), null, TimeSpan.Zero, Ct);

        await api.Services.GetRequiredService<VaultCatalog>().RekeyAsync(await ann.VaultIdAsync(), ann.User.Id, ann.UserKey, Ct);

        var entry = Assert.Single(await log.ListAsync(Session(ann), new FetchLogQuery("Arbeit", null, null), 10, Ct));
        Assert.Equal("data.example", entry.Host);
        Assert.Equal("/a", entry.Path);
        Assert.Equal(P("/Arbeit/a.csv"), entry.Target);
        Assert.Equal(FetchLog.WebApp, entry.App);
    }

    [Fact]
    public async Task A_vault_with_many_entries_finishes_its_re_key_in_batches_before_the_finish_and_they_stay_readable()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        var log = api.Services.GetRequiredService<FetchLog>();
        var catalog = api.Services.GetRequiredService<VaultCatalog>();
        var session = Session(ann);
        // Answers, not refusals: those past a few an hour are counted in one entry.
        var refused = FetchResult.Answer(404, "Not Found", ReadOnlyMemory<byte>.Empty);
        const int count = 2 * FetchLog.ResealBatch + 201;
        await log.RecordAsync(session, new FetchRequest(new Uri("https://data.example/first"), P("/Arbeit/Sources/first.md"), null), refused, null, TimeSpan.Zero, Ct);
        for (var i = 1; i < count; i++)
        {
            await log.RecordAsync(session, new FetchRequest(new Uri($"https://data.example/{i}"), null, P("/Arbeit/a.csv")), refused, null, TimeSpan.Zero, Ct);
        }

        async Task<Dictionary<ObjectId, byte[]>> SealedAsync() =>
            (await Fetches.Find(d => d.Vault == vaultId).ToListAsync(Ct)).ToDictionary(d => d.Id, d => d.Details!);
        var before = await SealedAsync();
        Assert.Equal(count, before.Count);
        Dictionary<ObjectId, byte[]>? atFinish = null;
        catalog.RekeyFaultAt = async point =>
        {
            if (point == "before-finish") atFinish ??= await SealedAsync();
        };
        try
        {
            await catalog.RekeyAsync(vaultId, ann.User.Id, ann.UserKey, Ct);
        }
        finally
        {
            catalog.RekeyFaultAt = null;
        }

        // Every entry was sealed again before the finish began: the finish has nothing of the log's size left to do.
        Assert.NotNull(atFinish);
        Assert.All(before, b => Assert.False(b.Value.AsSpan().SequenceEqual(atFinish![b.Key])));
        var after = Session(ann);
        var query = new FetchLogQuery("Arbeit", null, null);
        Assert.Equal(count, (await log.SummaryAsync(after, query, Ct)).Sum(r => r.Count));
        Assert.All(await log.ListAsync(after, query, FetchLog.MaxList, Ct), e => Assert.Equal("data.example", e.Host));
        // The oldest too, found by its sealed source.
        var first = Assert.Single(await log.ListAsync(after, new FetchLogQuery(null, P("/Arbeit/Sources/first.md"), null), 10, Ct));
        Assert.Equal("/first", first.Path);
    }

    [Fact]
    public async Task An_entry_logged_while_its_vault_is_re_keyed_is_sealed_for_its_person_and_readable_afterwards()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var vaultId = await ann.VaultIdAsync();
        var log = api.Services.GetRequiredService<FetchLog>();
        var catalog = api.Services.GetRequiredService<VaultCatalog>();
        catalog.RekeyFaultAt = async point =>
        {
            if (point == "before-finish")
            {
                await log.RecordAsync(
                    Session(ann), new FetchRequest(new Uri("https://data.example/during"), null, P("/Arbeit/a.csv")), FetchResult.Refused(FetchRefusals.NotAllowed, "no"), null,
                    TimeSpan.Zero, Ct);
            }
        };
        try
        {
            await catalog.RekeyAsync(vaultId, ann.User.Id, ann.UserKey, Ct);
        }
        finally
        {
            catalog.RekeyFaultAt = null;
        }

        var doc = Assert.Single(await EntriesOfAsync(ann.User));
        Assert.Equal(vaultId, doc.Vault);
        Assert.True(doc.UserSealed);
        var entry = Assert.Single(await log.ListAsync(Session(ann), new FetchLogQuery("Arbeit", null, null), 10, Ct));
        Assert.Equal(("data.example", "/during"), (entry.Host, entry.Path));
        Assert.Equal(P("/Arbeit/a.csv"), entry.Target);
    }

    [Fact]
    public async Task The_vault_s_fetch_log_route_gives_the_summary_and_the_entries_of_a_period()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var log = api.Services.GetRequiredService<FetchLog>();
        await log.RecordAsync(
            Session(ann), new FetchRequest(new Uri("https://data.example/a?x=1"), null, P("/Arbeit/a.csv")),
            FetchResult.Answer(200, "OK", new byte[42], "text/csv", "text/plain"), "site1", TimeSpan.FromMilliseconds(250), Ct);

        using var response = await ann.GetAsync("/api/vaults/Arbeit/fetches?days=1");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var view = await RestClient.JsonAsync(response);
        Assert.Equal(1, view["days"]!.GetValue<int>());
        var row = Assert.Single(view["summary"]!.AsArray())!;
        Assert.Equal(1, row["count"]!.GetValue<int>());
        Assert.Equal(ann.Username, row["person"]!.GetValue<string>());
        Assert.Equal("web app", row["app"]!.GetValue<string>());
        var entry = Assert.Single(view["entries"]!.AsArray())!;
        Assert.Equal("data.example", entry["host"]!.GetValue<string>());
        Assert.Equal("/a", entry["path"]!.GetValue<string>());
        Assert.Equal("/Arbeit/a.csv", entry["target"]!.GetValue<string>());
        Assert.Equal("200", entry["status"]!.GetValue<string>());
        Assert.Equal(42, entry["bytes"]!.GetValue<long>());
        Assert.Equal(250, entry["durationMs"]!.GetValue<long>());

        using var period = await ann.GetAsync("/api/vaults/Arbeit/fetches?days=3");
        Assert.Equal(HttpStatusCode.BadRequest, period.StatusCode);
        using var none = await ann.GetAsync("/api/vaults/Nowhere/fetches");
        Assert.Equal(HttpStatusCode.NotFound, none.StatusCode);
        // Still there with curl off: the Wikipedia articles' fetches, which agents make without it, are logged too.
        using var off = await ann.On(Api(curl: false)).GetAsync("/api/vaults/Arbeit/fetches");
        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
    }
}
