// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Curl;
using Kumbu.Core.Filters;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;

namespace Kumbu.Server.Tests.Curl;

/// <summary>
/// A table's Update from source (update tables from source design §4): the person's session fetches a named source's body
/// for her browser, the version she saw, confirmed where another member wrote it, its parameters bound, through the fetcher.
/// A fake fetcher answers where a body is wanted; the real one refuses <c>localhost</c>, which isn't public.
/// </summary>
[Collection("app")]
public sealed class TableSourceFetchTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Source = """
        ---
        type: source
        url: https://localhost/api/rates.csv?from={from}
        format: csv
        params:
          from: { type: text, default: now-7d }
        ---
        The rates.
        """;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private WebApplicationFactory<Program> Api(bool curl = true, IFetcher? fetcher = null, IFilterRunner? filters = null)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", curl ? "true" : "false");
            b.UseSetting("Kumbu:Curl:Key", Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
            if (fetcher is not null) b.ConfigureTestServices(s => s.AddScoped(_ => fetcher));
            if (filters is not null) b.ConfigureTestServices(s => s.AddScoped(_ => filters));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>Answers every fetch with <see cref="Answer"/>, and keeps what it was asked.</summary>
    private sealed class FakeFetcher : IFetcher
    {
        public List<FetchRequest> Asked { get; } = [];

        public FetchResult Answer { get; set; } = FetchResult.Answer(200, "OK", Encoding.UTF8.GetBytes("Day;Rate\n2026-12-01;1.5\n"), "text/csv; charset=utf-8");

        public Task<FetchResult> FetchAsync(FetchRequest request, CancellationToken ct)
        {
            Asked.Add(request);
            return Task.FromResult(Answer);
        }

        public Task<FetchSite?> SiteAsync(Uri url, CancellationToken ct) => Task.FromResult<FetchSite?>(new FetchSite(null, [url.Host], [], []));
    }

    private static async Task<JsonNode> ShownAsync(RestClient user, string path, params string[] param)
    {
        var query = string.Concat(param.Select(p => "&param=" + Uri.EscapeDataString(p)));
        using var response = await user.GetAsync($"/api/account/fetch-sources?path={Uri.EscapeDataString(path)}{query}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static Task<HttpResponseMessage> FetchAsync(RestClient user, string path, string version, params string[] param) =>
        user.SendAsync(HttpMethod.Post, "/api/account/fetch-sources/fetch", new { path, version, @params = param });

    [Fact]
    public async Task The_body_comes_back_untouched_with_the_sites_content_type_and_the_parameters_bound()
    {
        var fetcher = new FakeFetcher();
        var user = await RestClient.NewAsync(Api(fetcher: fetcher));
        await user.CreateAsync("Sources/rates.md", Source);
        var shown = await ShownAsync(user, "/Arbeit/Sources/rates.md", "from=now-30d");
        Assert.Equal("https://localhost/api/rates.csv?from=now-30d", shown["bound"]!.GetValue<string>());

        using var response = await FetchAsync(user, "/Arbeit/Sources/rates.md", shown["version"]!.GetValue<string>(), "from=now-30d");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("Day;Rate\n2026-12-01;1.5\n", await response.Content.ReadAsStringAsync(Ct));
        Assert.Equal("text/csv; charset=utf-8", response.Headers.GetValues("Kumbu-Content-Type").Single());
        var asked = Assert.Single(fetcher.Asked);
        Assert.Equal("https://localhost/api/rates.csv?from=now-30d", asked.Url.AbsoluteUri);
        Assert.Equal("/Arbeit/Sources/rates.md", asked.Source!.Value);
        Assert.Null(asked.Target);
    }

    [Fact]
    public async Task Without_parameters_the_defaults_bind_and_an_unknown_one_is_refused()
    {
        var fetcher = new FakeFetcher();
        var user = await RestClient.NewAsync(Api(fetcher: fetcher));
        await user.CreateAsync("Sources/rates.md", Source);
        var shown = await ShownAsync(user, "/Arbeit/Sources/rates.md");
        Assert.Equal("https://localhost/api/rates.csv?from=now-7d", shown["bound"]!.GetValue<string>());

        var unknown = await ShownAsync(user, "/Arbeit/Sources/rates.md", "to=now");
        Assert.Null(unknown["bound"]);
        Assert.NotEmpty(unknown["problems"]!.AsArray());
        using var refused = await FetchAsync(user, "/Arbeit/Sources/rates.md", shown["version"]!.GetValue<string>(), "to=now");
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Empty(fetcher.Asked);
    }

    [Fact]
    public async Task A_version_the_person_did_not_see_is_refused()
    {
        var fetcher = new FakeFetcher();
        var user = await RestClient.NewAsync(Api(fetcher: fetcher));
        await user.CreateAsync("Sources/rates.md", Source);

        using var refused = await FetchAsync(user, "/Arbeit/Sources/rates.md", "not-the-version");

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Empty(fetcher.Asked);
    }

    [Fact]
    public async Task A_source_another_member_wrote_runs_for_the_session_only_once_confirmed()
    {
        var fetcher = new FakeFetcher();
        var api = Api(fetcher: fetcher);
        var ann = await RestClient.NewAsync(api);
        var bob = await RestClient.NewAsync(api);
        await ann.ShareWithAsync(bob, "Team", MemberRole.Write, label: "Bob");
        await ann.CreateAsync("Sources/rates.md", Source);
        var version = (await ShownAsync(bob, "/Team/Sources/rates.md"))["version"]!.GetValue<string>();

        using (var refused = await FetchAsync(bob, "/Team/Sources/rates.md", version))
        {
            Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
            Assert.Equal("unconfirmed", (await RestClient.JsonAsync(refused))["code"]!.GetValue<string>());
        }

        Assert.Empty(fetcher.Asked);
        using (var confirmed = await bob.SendAsync(HttpMethod.Post, "/api/account/fetch-sources/confirm", new { path = "/Team/Sources/rates.md", version }))
        {
            Assert.Equal(HttpStatusCode.NoContent, confirmed.StatusCode);
        }

        using var fetched = await FetchAsync(bob, "/Team/Sources/rates.md", version);
        Assert.Equal(HttpStatusCode.OK, fetched.StatusCode);
        Assert.Equal(version, Assert.Single(fetcher.Asked).SourceByOther);
    }

    [Fact]
    public async Task Another_status_answers_its_status_line_without_the_body()
    {
        var fetcher = new FakeFetcher { Answer = FetchResult.Answer(401, "Unauthorized", Encoding.UTF8.GetBytes("token sk-secret is wrong")) };
        var user = await RestClient.NewAsync(Api(fetcher: fetcher));
        await user.CreateAsync("Sources/rates.md", Source);
        var version = (await ShownAsync(user, "/Arbeit/Sources/rates.md"))["version"]!.GetValue<string>();

        using var response = await FetchAsync(user, "/Arbeit/Sources/rates.md", version);

        Assert.Equal(HttpStatusCode.BadGateway, response.StatusCode);
        var text = await response.Content.ReadAsStringAsync(Ct);
        Assert.Contains("localhost answered 401 Unauthorized.", text);
        Assert.DoesNotContain("sk-secret", text);
    }

    [Fact]
    public async Task A_refusal_of_the_real_fetcher_passes_its_sentence_and_is_logged_in_the_sources_vault()
    {
        var user = await RestClient.NewAsync(Api());
        await user.CreateAsync("Sources/rates.md", Source);
        var version = (await ShownAsync(user, "/Arbeit/Sources/rates.md"))["version"]!.GetValue<string>();

        using (var refused = await FetchAsync(user, "/Arbeit/Sources/rates.md", version))
        {
            Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
            var body = await RestClient.JsonAsync(refused);
            Assert.Equal(FetchRefusals.NotAllowed, body["code"]!.GetValue<string>());
            Assert.StartsWith("Localhost isn't among the sites you let your agents fetch from.", body["error"]!.GetValue<string>());
        }

        using var log = await user.GetAsync($"/api/vaults/{user.Vault}/fetches");
        Assert.Equal(HttpStatusCode.OK, log.StatusCode);
        Assert.Contains("/Arbeit/Sources/rates.md", await log.Content.ReadAsStringAsync(Ct));
    }

    [Fact]
    public async Task The_vaults_sources_are_listed_for_the_picker()
    {
        var user = await RestClient.NewAsync(Api(fetcher: new FakeFetcher()));
        await user.CreateAsync("Sources/rates.md", Source);
        await user.CreateAsync("Notes/plain.md", "Not a source.");

        using var response = await user.GetAsync($"/api/account/fetch-sources/list?vault={user.Vault}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var listed = Assert.Single((await RestClient.JsonAsync(response)).AsArray());
        Assert.Equal("/Arbeit/Sources/rates.md", listed!["path"]!.GetValue<string>());
        Assert.Equal("localhost", listed["host"]!.GetValue<string>());
        Assert.Equal("csv", listed["format"]!.GetValue<string>());
    }

    [Fact]
    public async Task Without_curl_on_the_server_there_is_nothing_to_fetch()
    {
        var user = await RestClient.NewAsync(Api(curl: false));
        await user.CreateAsync("Sources/rates.md", Source);

        using var response = await FetchAsync(user, "/Arbeit/Sources/rates.md", "any");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task An_api_key_cannot_fetch_a_source_for_a_table()
    {
        var user = await RestClient.NewAsync(Api(fetcher: new FakeFetcher()));
        await user.CreateAsync("Sources/rates.md", Source);
        var key = await user.KeyAsync("agent", Kumbu.Server.Accounts.KeyRight.Write);

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/account/fetch-sources/fetch")
        {
            Content = JsonContent.Create(new { path = "/Arbeit/Sources/rates.md", version = "any" }),
        };
        request.Headers.Authorization = new("Bearer", key);
        using var response = await _apis[0].CreateClient().SendAsync(request, Ct);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    private const string Filtered = """
        ---
        type: source
        url: https://localhost/api/temps.csv
        filter: deadband
        filter_args: { column: temp, band: 5 }
        ---
        The machine's temperatures, thinned.
        """;

    /// <summary>Answers every run with the input's first line, and keeps what it was asked.</summary>
    private sealed class FakeRunner : IFilterRunner
    {
        public List<FilterJob> Jobs { get; } = [];

        public Task<FilterResult> RunAsync(FilterJob job, CancellationToken ct)
        {
            Jobs.Add(job);
            return Task.FromResult(FilterResult.Done(Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(job.Input.Span).Split('\n')[0] + "\n"), TimeSpan.FromSeconds(1)));
        }
    }

    [Fact]
    public async Task A_sources_filter_runs_on_the_body_and_its_output_is_answered_as_csv()
    {
        var fetcher = new FakeFetcher { Answer = FetchResult.Answer(200, "OK", Encoding.UTF8.GetBytes("time,temp\n1,690\n2,550\n"), "application/octet-stream") };
        var runner = new FakeRunner();
        var user = await RestClient.NewAsync(Api(fetcher: fetcher, filters: runner));
        await user.CreateAsync("Sources/temps.md", Filtered);
        var shown = await ShownAsync(user, "/Arbeit/Sources/temps.md");

        using var response = await FetchAsync(user, "/Arbeit/Sources/temps.md", shown["version"]!.GetValue<string>());

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("time,temp\n", await response.Content.ReadAsStringAsync(Ct));
        Assert.Equal("text/csv", response.Headers.GetValues("Kumbu-Content-Type").Single());
        var job = Assert.Single(runner.Jobs);
        Assert.Equal("deadband", job.Name);
        Assert.Equal(new Kumbu.Core.Queries.NumberValue(5), job.Params["band"]);
    }

    [Fact]
    public async Task A_sources_filter_with_filters_switched_off_is_refused_before_the_fetch()
    {
        var fetcher = new FakeFetcher();
        var user = await RestClient.NewAsync(Api(fetcher: fetcher));
        await user.CreateAsync("Sources/temps.md", Filtered);
        var shown = await ShownAsync(user, "/Arbeit/Sources/temps.md");

        using var response = await FetchAsync(user, "/Arbeit/Sources/temps.md", shown["version"]!.GetValue<string>());

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("filters are switched off on this server", await response.Content.ReadAsStringAsync(Ct));
        Assert.Empty(fetcher.Asked);
    }

    [Fact]
    public async Task The_picker_lists_a_sources_filter()
    {
        var user = await RestClient.NewAsync(Api(fetcher: new FakeFetcher()));
        await user.CreateAsync("Sources/temps.md", Filtered);

        using var response = await user.GetAsync($"/api/account/fetch-sources/list?vault={user.Vault}");

        var listed = Assert.Single((await RestClient.JsonAsync(response)).AsArray());
        Assert.Equal("deadband", listed!["filter"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_filters_a_source_may_name_are_the_builtins_then_the_vaults_own()
    {
        var user = await RestClient.NewAsync(Api(fetcher: new FakeFetcher(), filters: new FakeRunner()));
        await user.CreateFileAsync("Filters/hot.py", Encoding.UTF8.GetBytes(""""
            """
            ---
            type: filter
            description: Keeps the hot rows.
            params:
              above: { type: number, default: 600, description: "How hot" }
            ---
            """
            print("x")
            """"));

        using var response = await user.GetAsync($"/api/account/filters?vault={user.Vault}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var listed = (await RestClient.JsonAsync(response)).AsArray();
        var deadband = listed.Single(f => f!["name"]!.GetValue<string>() == "deadband")!;
        Assert.True(deadband["builtin"]!.GetValue<bool>());
        Assert.Contains(deadband["params"]!.AsArray(), p => p!["name"]!.GetValue<string>() == "column" && p["required"]!.GetValue<bool>());
        var own = listed[^1]!;
        Assert.Equal("/Arbeit/Filters/hot.py", own["name"]!.GetValue<string>());
        Assert.False(own["builtin"]!.GetValue<bool>());
        Assert.Equal("Keeps the hot rows.", own["description"]!.GetValue<string>());
        var above = Assert.Single(own["params"]!.AsArray())!;
        Assert.Equal("number", above["type"]!.GetValue<string>());
        Assert.Equal("600", above["default"]!.GetValue<string>());
        Assert.Equal("How hot", above["description"]!.GetValue<string>());
    }

    [Fact]
    public async Task Without_filters_on_the_server_none_are_offered()
    {
        var user = await RestClient.NewAsync(Api(fetcher: new FakeFetcher()));

        using var response = await user.GetAsync($"/api/account/filters?vault={user.Vault}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
