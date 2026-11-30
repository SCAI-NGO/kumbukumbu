// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using Kumbu.Core.Curl;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Curl;

/// <summary>
/// The fetch log's bounds and views after the 0.8.0 audit: refusals past a few an hour counted in one entry (S8-20), a
/// path kept to <see cref="FetchLog.MaxPath"/> characters, paging (S8-21), the person's own view of every fetch of hers,
/// those without a vault included (D3), and an entry without a vault shown to the app that made it only (L8-12). No test
/// reaches the network.
/// </summary>
[Collection("app")]
public sealed class FetchLogBoundsTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api()
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", "true");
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

    private static async Task<string> KeyAsync(RestClient user, string name, params string[] vaultIds)
    {
        var (key, _) = await user.Api.Services.GetRequiredService<ApiKeys>().CreateAsync(
            user.User, user.UserKey, DateTime.UtcNow, name, vaultIds.ToDictionary(v => v, _ => KeyRight.Write), Ct, mayFetch: true);
        return key;
    }

    private static async Task<string> ShAsync(RestClient user, string key, string command) => (await user.ShAsync(command, key)).Text;

    private static RequestCaller Session(RestClient user) =>
        RequestCaller.ForSession(user.User, user.UserKey, DateTime.UtcNow, true, user.Api.Services.GetRequiredService<VaultCatalog>());

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var parsed) ? parsed : throw new ArgumentException(path);

    [Fact]
    public async Task Refusals_past_a_few_an_hour_are_counted_in_one_entry()
    {
        var ann = await RestClient.NewAsync(Api());
        var log = ann.Api.Services.GetRequiredService<FetchLog>();
        var session = Session(ann);
        var refused = FetchResult.Refused(FetchRefusals.NotAllowed, "no");
        for (var i = 0; i < FetchLog.RefusalsPerHour + 10; i++)
        {
            await log.RecordAsync(session, new FetchRequest(new Uri($"https://data.example/{i}"), null, P("/Arbeit/a.csv")), refused, null, TimeSpan.Zero, Ct);
        }

        var docs = await Fetches.Find(d => d.User == ann.User.Id).ToListAsync(Ct);
        Assert.Equal(FetchLog.RefusalsPerHour, docs.Count);
        Assert.Equal(10, docs.Sum(d => d.More));
        var row = Assert.Single(await log.SummaryAsync(session, new FetchLogQuery("Arbeit", null, null), Ct));
        Assert.Equal(FetchLog.RefusalsPerHour + 10, row.Count);
        Assert.Equal(11, (await log.ListAsync(session, new FetchLogQuery("Arbeit", null, null), 1, Ct)).Single().Tries);
    }

    [Fact]
    public async Task A_long_path_is_kept_cut_with_its_length()
    {
        var ann = await RestClient.NewAsync(Api());
        var log = ann.Api.Services.GetRequiredService<FetchLog>();
        var path = "/" + new string('p', 5000);

        await log.RecordAsync(Session(ann), new FetchRequest(new Uri("https://data.example" + path), null, P("/Arbeit/a.csv")), FetchResult.Refused(FetchRefusals.NotAllowed, "no"), null, TimeSpan.Zero, Ct);

        var entry = Assert.Single(await log.ListAsync(Session(ann), new FetchLogQuery("Arbeit", null, null), 10, Ct));
        Assert.Equal(path[..FetchLog.MaxPath] + "… (5001 characters)", entry.Path);
    }

    [Fact]
    public async Task The_window_pages_back_past_the_newest_200()
    {
        var ann = await RestClient.NewAsync(Api());
        var log = ann.Api.Services.GetRequiredService<FetchLog>();
        var answer = FetchResult.Answer(404, "Not Found", ReadOnlyMemory<byte>.Empty);
        for (var i = 0; i < FetchLog.MaxList + 5; i++)
        {
            await log.RecordAsync(Session(ann), new FetchRequest(new Uri($"https://data.example/{i}"), null, P("/Arbeit/a.csv")), answer, null, TimeSpan.Zero, Ct);
        }

        using var first = await ann.GetAsync("/api/vaults/Arbeit/fetches?days=1");
        var page = await RestClient.JsonAsync(first);
        Assert.Equal(FetchLog.MaxList, page["entries"]!.AsArray().Count);
        var next = page["next"]!.GetValue<string>();
        using var second = await ann.GetAsync($"/api/vaults/Arbeit/fetches?days=1&before={Uri.EscapeDataString(next)}");
        var older = await RestClient.JsonAsync(second);

        var paths = page["entries"]!.AsArray().Concat(older["entries"]!.AsArray()).Select(e => e!["path"]!.GetValue<string>()).ToList();
        Assert.Equal(FetchLog.MaxList + 5, paths.Distinct().Count());
        Assert.Equal("/0", paths[^1]);
        Assert.Null(older["next"]);
    }

    [Fact]
    public async Task A_fetch_without_a_vault_is_in_the_persons_own_view_and_only_its_apps_log()
    {
        var ann = await RestClient.NewAsync(Api());
        var vaultId = await ann.VaultIdAsync();
        var agent = await KeyAsync(ann, "agent", vaultId);
        var other = await KeyAsync(ann, "other", vaultId);

        await ShAsync(ann, agent, "curl https://data.example/collect/secret");

        Assert.Contains("data.example/collect/secret", await ShAsync(ann, agent, "curl log --list"));
        Assert.Equal("curl: no fetches you can see", await ShAsync(ann, other, "curl log --list"));
        using var vaultView = await ann.GetAsync("/api/vaults/Arbeit/fetches?days=1");
        Assert.Empty((await RestClient.JsonAsync(vaultView))["entries"]!.AsArray());
        using var mine = await ann.GetAsync("/api/account/fetches?days=1");
        Assert.Equal(HttpStatusCode.OK, mine.StatusCode);
        var entry = Assert.Single((await RestClient.JsonAsync(mine))["entries"]!.AsArray())!;
        Assert.Equal("/collect/secret", entry["path"]!.GetValue<string>());
        Assert.Equal("agent", entry["app"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_persons_own_view_is_hers_only_and_not_for_a_key()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        var agent = await KeyAsync(ann, "agent", await ann.VaultIdAsync());

        using var byKey = await ann.GetAsync("/api/account/fetches", agent);
        Assert.Equal(HttpStatusCode.Forbidden, byKey.StatusCode);
    }
    [Fact]
    public async Task A_refusal_is_counted_only_into_an_entry_of_its_own_vault()
    {
        var ann = await RestClient.NewAsync(Api());
        var log = ann.Api.Services.GetRequiredService<FetchLog>();
        var session = Session(ann);
        var refused = FetchResult.Refused(FetchRefusals.NotAllowed, "no");
        for (var i = 0; i < FetchLog.RefusalsPerHour; i++)
        {
            await log.RecordAsync(session, new FetchRequest(new Uri($"https://data.example/{i}"), null, P("/Arbeit/a.csv")), refused, null, TimeSpan.Zero, Ct);
        }

        await log.RecordAsync(session, new FetchRequest(new Uri("https://data.example/elsewhere"), null, null), refused, null, TimeSpan.Zero, Ct);

        var withoutVault = Assert.Single(await Fetches.Find(d => d.User == ann.User.Id && d.Vault == null).ToListAsync(Ct));
        Assert.Equal(0, withoutVault.More);
        Assert.Equal(0, (await Fetches.Find(d => d.User == ann.User.Id && d.Vault != null).ToListAsync(Ct)).Sum(d => d.More));
    }

    [Fact]
    public async Task Curl_log_in_a_session_leaves_out_an_app_of_hidden_vaults_only()
    {
        var api = Api();
        var ann = await RestClient.NewAsync(api);
        using (var created = await ann.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Tagebuch" }))
        {
            Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        }

        var diaryId = await RestClient.Existing(api, ann.User, ann.UserKey, ann.Session, "Tagebuch").VaultIdAsync();
        var diaryAgent = await KeyAsync(ann, "diary agent", diaryId);
        await ShAsync(ann, diaryAgent, "curl https://data.example/collect/secret");
        var services = api.Services;
        IFetchLog For(RequestCaller caller) =>
            new FetchLog.ForCaller(services.GetRequiredService<FetchLog>(), caller, services.GetRequiredService<ApiKeys>(), services.GetRequiredService<Connections>());
        var hiding = RequestCaller.ForSession(
            ann.User, ann.UserKey, DateTime.UtcNow, true, services.GetRequiredService<VaultCatalog>(),
            new SessionDiscreet(false, null, DiscreetVaults.SealList(ann.User.Id, ann.UserKey, [diaryId]), null));

        Assert.Empty(await For(hiding).ListAsync(new FetchLogQuery(null, null, null), 10, Ct));
        Assert.Empty(await For(hiding).SummaryAsync(new FetchLogQuery(null, null, null), Ct));
        Assert.Single(await For(Session(ann)).ListAsync(new FetchLogQuery(null, null, null), 10, Ct));
    }
}
