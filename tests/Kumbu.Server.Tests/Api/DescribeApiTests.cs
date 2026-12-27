// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Kumbu.Core.Ai;
using Kumbu.Server.Ai;
using Kumbu.Server.Drives;
using Kumbu.Server.Providers;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Drives;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Api;

/// <summary>Describing an image (understanding documents spec §2): one rendered picture goes out and no name, every refusal
/// comes before that, and the answer has the frames of a run.</summary>
[Collection("app")]
public sealed class DescribeApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-ant-test-key-0042", Image = "Trips/secret-beach.png";

    private readonly FakeProvider _provider = new();
    private readonly List<WebApplicationFactory<Program>> _hosts = [];

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    /// <summary>Anthropic's models, and a description without the provider's token counts.</summary>
    private sealed class FakeProvider : ILlmProvider
    {
        public List<LlmCall> Calls { get; } = [];

        /// <summary>What happens during the next listing, once.</summary>
        public Func<Task>? Listing { get; set; }

        public string Id => "anthropic";

        public string Name => "Anthropic · Claude";

        public string KeyUrl => "https://example.org";

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(KeyCheck.Good);

        public async Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct)
        {
            if (Listing is { } meanwhile)
            {
                Listing = null;
                await meanwhile();
            }

            return ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"];
        }

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            lock (Calls) Calls.Add(call);
            await Task.Yield();
            yield return LlmEvent.Delta("A beach.");
            yield return LlmEvent.Done("end_turn", 0, 0);
        }
    }

    private WebApplicationFactory<Program> Api(WebApplicationFactory<Program>? on = null, bool adultMode = true, bool blind = false)
    {
        var api = (on ?? app.PublicApi).WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Providers:SealingKey", Convert.ToBase64String(Enumerable.Repeat((byte)9, 32).ToArray()));
            b.UseSetting("Kumbu:AiActions:Enabled", "true");
            b.UseSetting("Kumbu:AiActions:AdultMode", adultMode ? "true" : "false");
            b.ConfigureServices(services =>
            {
                services.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(_provider);
                if (blind)
                {
                    var shipped = ModelRegistry.Shipped;
                    services.RemoveAll<ModelRegistry>().AddSingleton(new ModelRegistry([.. shipped.Models.Select(m => m with { Vision = false })], shipped.RestrictedInAdult));
                }
            });
        });
        _hosts.Add(api);
        return api;
    }

    private static async Task SaveKeyAsync(RestClient user)
    {
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/ai/keys/anthropic", new { key = Key });
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
    }

    private async Task<(RestClient User, string Version)> WithImageAsync(WebApplicationFactory<Program>? api = null)
    {
        var user = await RestClient.NewAsync(api ?? Api());
        await SaveKeyAsync(user);
        return (user, await user.CreateFileAsync(Image, FakePdfSidecar.SolidPng(64, 48)));
    }

    private static Task<HttpResponseMessage> SendAsync(
        RestClient user, string version, string path = Image, string? vault = null, string level = "balanced", string language = "de", string? bearer = null) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/describe", new { vault = vault ?? user.Vault, path, version, level, language }, bearer);

    private static async Task<(HttpStatusCode Status, string? Error, string? Code)> RefusedAsync(Task<HttpResponseMessage> sent)
    {
        using var response = await sent;
        if (response.IsSuccessStatusCode) return (response.StatusCode, null, null);
        var body = await RestClient.JsonAsync(response);
        return (response.StatusCode, body["error"]!.GetValue<string>(), body["code"]?.GetValue<string>());
    }

    private static async Task<List<JsonNode>> FramesAsync(HttpResponseMessage response)
    {
        var text = await response.Content.ReadAsStringAsync(Ct);
        Assert.True(response.IsSuccessStatusCode, text);
        return [.. text.Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => JsonNode.Parse(l)!)];
    }

    [Fact]
    public async Task One_rendered_picture_goes_out_without_a_name_and_the_answer_streams_as_frames()
    {
        var (user, version) = await WithImageAsync();

        using var response = await SendAsync(user, version);
        var frames = await FramesAsync(response);

        Assert.Equal("application/x-ndjson", response.Content.Headers.ContentType!.MediaType);
        Assert.Equal(["start", "text", "done"], frames.Select(f => f["t"]!.GetValue<string>()));
        Assert.Equal(("show", "balanced", "Claude Sonnet 5.5"), (frames[0]["mode"]!.GetValue<string>(), frames[0]["level"]!.GetValue<string>(), frames[0]["model"]!.GetValue<string>()));
        Assert.Equal("A beach.", frames[1]["d"]!.GetValue<string>());
        var call = Assert.Single(_provider.Calls);
        var picture = Assert.Single(call.Parts!, p => p.Picture is not null);
        Assert.Equal("image/png", picture.MediaType);
        Assert.Equal(1568, app.Sidecar.ImageRequests[^1].Target.LongEdge);
        var sent = call.System + call.User + string.Concat(call.Parts!.Select(p => p.Text));
        Assert.Contains("Write the description in German", sent);
        Assert.All(["beach", "Trips", user.Vault, user.Username], name => Assert.DoesNotContain(name, sent));
        Assert.Matches("^<(picture-[0-9a-f]{16})></\\1>$", string.Concat(call.Parts!.Select(p => p.Text)));
        Assert.Contains(call.Parts![0].Text!, call.System);
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Equal("balanced", info["remembered"]!["describe"]!.GetValue<string>());
    }

    [Fact]
    public async Task What_isnt_there_changed_or_no_image_is_refused()
    {
        var (user, version) = await WithImageAsync();
        var note = await user.CreateAsync("Note.md", "Text.");
        var pdf = await user.CreateFileAsync("Paper.pdf", "%PDF-1.7\n%%EOF"u8.ToArray());

        Assert.Equal(HttpStatusCode.NotFound, (await RefusedAsync(SendAsync(user, version, "Trips/none.png"))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await RefusedAsync(SendAsync(user, version, vault: "Nowhere"))).Status);
        Assert.Equal((HttpStatusCode.Conflict, DescribeApi.ChangedSentence, null), await RefusedAsync(SendAsync(user, "another")));
        Assert.Equal(HttpStatusCode.BadRequest, (await RefusedAsync(SendAsync(user, note, "Note.md"))).Status);
        Assert.Equal((HttpStatusCode.BadRequest, DescribeApi.NoImageSentence, null), await RefusedAsync(SendAsync(user, pdf, "Paper.pdf")));
        Assert.Equal(HttpStatusCode.BadRequest, (await RefusedAsync(SendAsync(user, version, level: "best"))).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await RefusedAsync(SendAsync(user, version, language: "Klingon"))).Status);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task An_image_Not_for_AI_by_itself_or_by_its_vault_never_goes_out()
    {
        var (user, version) = await WithImageAsync();
        async Task MarkAsync(string path, object body)
        {
            using var set = await user.SendAsync(HttpMethod.Put, path, body);
            Assert.True(set.IsSuccessStatusCode, $"{set.StatusCode}");
        }

        await MarkAsync("/api/protection", new { path = $"/{user.Vault}/{Image}", notForAi = true });
        Assert.Equal((HttpStatusCode.Forbidden, DescribeApi.NotForAiSentence, null), await RefusedAsync(SendAsync(user, version)));
        await MarkAsync("/api/protection", new { path = $"/{user.Vault}/{Image}", notForAi = false });
        await MarkAsync($"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true });
        Assert.Equal((HttpStatusCode.Forbidden, DescribeApi.NotForAiSentence, null), await RefusedAsync(SendAsync(user, version)));
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task Without_a_model_that_reads_pictures_the_info_and_the_run_say_so()
    {
        var (user, version) = await WithImageAsync(Api(blind: true));

        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        var vault = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}"));

        Assert.Equal((HttpStatusCode.Conflict, LevelResolver.NoVision, null), await RefusedAsync(SendAsync(user, version)));
        Assert.All([info, vault], v =>
        {
            Assert.Equal("anthropic/claude-sonnet-5-5", v["resolved"]!["balanced"]!["model"]!.GetValue<string>());
            Assert.Equal(LevelResolver.NoVision, v["resolvedVision"]!["balanced"]!["reason"]!.GetValue<string>());
        });
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task The_vaults_rules_hold_as_they_are_when_the_picture_goes_out()
    {
        var (user, version) = await WithImageAsync();
        _provider.Listing = async () =>
        {
            using var limited = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { policy = new { providers = new[] { "mistral" } } });
            Assert.Equal(HttpStatusCode.NoContent, limited.StatusCode);
        };

        var (status, error, _) = await RefusedAsync(SendAsync(user, version));

        Assert.Equal(HttpStatusCode.Conflict, status);
        Assert.StartsWith($"The owner of the vault {user.Vault} limits", error);
        Assert.Empty(_provider.Calls);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_mark_set_while_the_picture_is_prepared_keeps_it_here(bool vault)
    {
        var (user, version) = await WithImageAsync();
        _provider.Listing = async () =>
        {
            using var marked = vault
                ? await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true })
                : await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/{Image}", notForAi = true });
            Assert.True(marked.IsSuccessStatusCode);
        };

        Assert.Equal((HttpStatusCode.Forbidden, DescribeApi.NotForAiSentence, null), await RefusedAsync(SendAsync(user, version)));
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task A_share_that_ends_while_the_picture_is_prepared_keeps_it_here()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await SaveKeyAsync(user);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var version = await alice.CreateFileAsync(Image, FakePdfSidecar.SolidPng(64, 48));
        _provider.Listing = async () =>
        {
            using var revoked = await alice.SendAsync(HttpMethod.Post, $"/api/vaults/{alice.Vault}/memberships/{membership}/revoke", new { });
            Assert.True(revoked.IsSuccessStatusCode);
        };

        Assert.Equal(HttpStatusCode.NotFound, (await RefusedAsync(SendAsync(user, version, vault: "Shared"))).Status);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task An_image_in_a_vault_read_again_meanwhile_is_asked_for_again()
    {
        var (user, version) = await WithImageAsync();
        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        var statuses = new List<HttpStatusCode>();
        async Task LimitAsync(string provider)
        {
            var was = (await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}")))["policy"];
            using var limited = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { policy = new { providers = new[] { provider }, was } });
            statuses.Add(limited.StatusCode);
        }

        _provider.Listing = async () =>
        {
            // The first loses its answer, so the second goes to the vault read again, which the run doesn't hold.
            catalog.MetaFaultAt = point => point == "after-provider-write" ? throw new InvalidOperationException("The answer was lost.") : Task.CompletedTask;
            await LimitAsync("tensorx");
            catalog.MetaFaultAt = null;
            await LimitAsync("mistral");
        };

        Assert.Equal(AiApi.VaultChangedSentence, (await RefusedAsync(SendAsync(user, version))).Error);
        Assert.Equal([HttpStatusCode.InternalServerError, HttpStatusCode.NoContent], statuses);
        Assert.StartsWith($"The owner of the vault {user.Vault} limits", (await RefusedAsync(SendAsync(user, version))).Error);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task An_adult_vaults_image_goes_nowhere_with_adult_mode_off()
    {
        var (user, version) = await WithImageAsync();
        using (var marked = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { adult = true })) Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);

        Assert.Equal((HttpStatusCode.Forbidden, AiApi.AdultOffSentence, null), await RefusedAsync(SendAsync(user.On(Api(adultMode: false)), version)));
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task On_a_server_key_a_picture_is_charged_its_estimate_and_stops_at_the_budget()
    {
        var api = Api();
        var providers = api.Services.GetRequiredService<ProviderStore>();
        var usage = api.Services.GetRequiredService<ProviderUsage>();
        const string seeded = "c_seed_anthropic";
        await providers.ReadAsync(Ct);
        try
        {
            await providers.SetKeyAsync(seeded, null, Key, Ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm].Serves = "all", Ct);
            await providers.SetCapabilityAsync(Capabilities.Llm, c => c.PersonBudget = 1_000, Ct);
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await user.CreateFileAsync(Image, FakePdfSidecar.SolidPng(64, 48));

            using (var run = await SendAsync(user, version)) await FramesAsync(run);
            var call = Assert.Single(_provider.Calls);
            var sent = call.System.Length + call.Parts!.Sum(p => p.Text?.Length ?? 0);
            // The charge comes after the response has ended.
            long used = 0;
            for (var i = 0; i < 200 && used == 0; i++)
            {
                used = (await usage.ViewAsync(user.User, Capabilities.Llm, Ct)).Used;
                if (used == 0) await Task.Delay(50, Ct);
            }

            Assert.Equal(AiCalls.PictureTokens + (sent + 3) / 4 + 2, used);
            var (status, _, code) = await RefusedAsync(SendAsync(user, version));
            Assert.Equal((HttpStatusCode.TooManyRequests, AiApi.BudgetCode), (status, code));
            Assert.Single(_provider.Calls);
        }
        finally
        {
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (null, null), Ct);
            await providers.SetKeyAsync(seeded, null, null, Ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument(), Ct);
        }
    }

    [Fact]
    public async Task An_image_on_a_drive_is_described_too()
    {
        var w = await DriveWorld.NewAsync(app, _hosts, new LogLines());
        w.Server.Put("/Notes/shot.png", FakePdfSidecar.SolidPng(64, 48));
        var api = Api(w.Host);
        var user = w.User.On(api);
        await SaveKeyAsync(user);
        await api.Services.GetRequiredService<DriveIndexer>().CheckAsync(
            (await api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>().OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == "Cloud").Vault, Ct);
        using var file = await user.GetAsync("/api/files/Cloud/Notes/shot.png");
        var version = file.Headers.ETag!.Tag.Trim('"');

        using var run = await SendAsync(user, version, "Notes/shot.png", "Cloud");

        Assert.Equal("done", (await FramesAsync(run))[^1]["t"]!.GetValue<string>());
        Assert.Equal(1, Assert.Single(_provider.Calls).Pictures);
    }

    [Fact]
    public async Task Only_the_persons_own_session_describes()
    {
        var (user, version) = await WithImageAsync();
        var key = await user.KeyAsync("agent", Kumbu.Server.Accounts.KeyRight.Write);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", new { name = "Claude", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        const string callback = "https://app.example/callback";
        var flow = await OAuthFlow.StartAsync(user.Api, user, id, await OAuthFlow.RegisterAsync(user.Api, callback), callback);
        await flow.AllowAsync();
        using var token = await flow.TokenAsync();
        var access = (await RestClient.JsonAsync(token))["access_token"]!.GetValue<string>();

        using var byKey = await SendAsync(user, version, bearer: key);
        using var byAgent = await SendAsync(user, version, bearer: access);

        Assert.Equal(HttpStatusCode.Forbidden, byKey.StatusCode);
        Assert.Contains(byAgent.StatusCode, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden });
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task With_the_sidecar_down_it_is_a_503_that_says_so()
    {
        var (user, version) = await WithImageAsync();
        app.Sidecar.Down = true;
        try
        {
            Assert.Equal((HttpStatusCode.ServiceUnavailable, DescribeApi.UnavailableSentence, null), await RefusedAsync(SendAsync(user, version)));
        }
        finally
        {
            app.Sidecar.Down = false;
        }

        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public void The_languages_are_the_web_apps() =>
        Assert.Equal(
            Directory.GetFileSystemEntries(Path.Combine(KumbuAppFactory.RepoRoot, "web", "src", "i18n", "locales")).Select(Path.GetFileNameWithoutExtension).Order(StringComparer.Ordinal),
            DocumentPrompts.Languages.Keys.Order(StringComparer.Ordinal));
}
