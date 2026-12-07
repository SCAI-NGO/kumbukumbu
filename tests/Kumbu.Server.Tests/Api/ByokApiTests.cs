// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Search;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Discreet;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>People's own TensorX keys over REST (BYOK spec, "API"): the key, the vaults' choice, new vaults, discreet
/// vaults, members, and that the key never shows.</summary>
[Collection("app")]
public sealed class ByokApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-tensorx-own-key-0001";
    private const string NewKey = "sk-tensorx-new-key-0002";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly ByokDriversTests.TensorX _tensorx = new();
    private readonly CapturedLog _log = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    /// <summary>The public instance with BYOK offered (or, with <paramref name="byok"/> false, not), TensorX faked.</summary>
    private WebApplicationFactory<Program> Api(bool byok = true, string? @default = null)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Byok", byok ? "true" : "false");
            if (@default is not null)
            {
                b.UseSetting("Kumbu:Embeddings:Providers:wire:Driver", "openai-compatible");
                b.UseSetting("Kumbu:Embeddings:Providers:wire:BaseUrl", "http://127.0.0.1:9/v1");
                b.UseSetting("Kumbu:Embeddings:Providers:wire:Model", "test-model");
                b.UseSetting("Kumbu:Embeddings:Default", @default);
            }

            b.ConfigureLogging(l => l.AddProvider(_log));
            b.ConfigureServices(services => services.AddHttpClient(EmbeddingDrivers.HttpClientName(Byok.Provider)).ConfigurePrimaryHttpMessageHandler(() => _tensorx));
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static Task IndexedAsync(RestClient user) => user.Api.Services.GetRequiredService<SearchIndex>().IdleAsync(TimeSpan.FromSeconds(10), Ct);

    private static async Task<HttpResponseMessage> SaveKeyAsync(RestClient user, string key, string? bearer = null) =>
        await user.SendAsync(HttpMethod.Put, "/api/account/embeddings-key", new { key }, bearer);

    private static async Task<JsonNode> KeyViewAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/account/embeddings-key");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await RestClient.JsonAsync(response);
    }

    private static async Task<HttpResponseMessage> ChooseAsync(RestClient user, string vault, string provider) =>
        await user.SendAsync(HttpMethod.Put, $"/api/vaults/{Uri.EscapeDataString(vault)}/embeddings", new { provider });

    private static async Task<string> ProviderOfAsync(RestClient user, string vault)
    {
        using var list = await user.GetAsync("/api/vaults");
        return (await RestClient.JsonAsync(list)).AsArray().Single(v => v!["name"]!.GetValue<string>() == vault)!["embeddings"]!.GetValue<string>();
    }

    private static async Task<JsonNode?> ByokEntryAsync(RestClient user)
    {
        using var list = await user.GetAsync("/api/embeddings");
        return (await RestClient.JsonAsync(list)).AsArray().SingleOrDefault(p => p!["name"]!.GetValue<string>() == Byok.Provider);
    }

    /// <summary>The copy of the key in the vault's stored meta, as its owner's key opens it; null for none.</summary>
    private static async Task<string?> StoredCopyAsync(RestClient owner, string vault)
    {
        var catalog = owner.Api.Services.GetRequiredService<VaultCatalog>();
        var access = (await catalog.OpenForUserAsync(owner.User.Id, owner.UserKey, Ct)).Single(a => a.Name == vault);
        return access.Vault.OpenMeta((await catalog.Vaults.Find(d => d.Id == access.Id).FirstAsync(Ct)).Meta).EmbeddingsKey;
    }

    private static Task<HttpResponseMessage> RemoveKeyAsync(RestClient user) => user.SendAsync(HttpMethod.Delete, "/api/account/embeddings-key");

    private async Task<RestClient> WithKeyAsync(string vault = "Garten")
    {
        var user = await RestClient.NewAsync(Api(), vault);
        using var saved = await SaveKeyAsync(user, Key);
        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        return user;
    }

    [Fact]
    public async Task The_list_offers_tensorx_and_asks_for_a_key_until_one_is_saved()
    {
        var user = await RestClient.NewAsync(Api());

        var before = await ByokEntryAsync(user);
        Assert.NotNull(before);
        Assert.Equal(("TensorX (your own key)", true, true, false), (before["label"]!.GetValue<string>(), before["external"]!.GetValue<bool>(), before["needsKey"]!.GetValue<bool>(), before["available"]!.GetValue<bool>()));
        var view = await KeyViewAsync(user);
        Assert.Equal((true, false), (view["offered"]!.GetValue<bool>(), view["keySaved"]!.GetValue<bool>()));

        using var saved = await SaveKeyAsync(user, Key);

        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.Equal((true, "0001"), ((await RestClient.JsonAsync(saved))["keySaved"]!.GetValue<bool>(), (await RestClient.JsonAsync(saved))["last4"]!.GetValue<string>()));
        var after = await ByokEntryAsync(user);
        Assert.Equal((false, true), (after!["needsKey"]!.GetValue<bool>(), after["available"]!.GetValue<bool>()));
        Assert.Equal("0001", (await KeyViewAsync(user))["last4"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_malformed_refused_or_unchecked_key_is_not_saved()
    {
        var user = await RestClient.NewAsync(Api());
        _tensorx.Refused.Add("sk-refused-key-0003");

        using var malformed = await SaveKeyAsync(user, "short");
        using var refused = await SaveKeyAsync(user, "sk-refused-key-0003");
        _tensorx.Down = true;
        using var unreachable = await SaveKeyAsync(user, Key);
        _tensorx.Down = false;

        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal("TensorX refused this key.", await RestClient.ErrorAsync(refused));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, unreachable.StatusCode);
        Assert.False((await KeyViewAsync(user))["keySaved"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Without_the_switch_or_with_an_external_default_nothing_is_offered()
    {
        foreach (var api in new[] { Api(byok: false), Api(byok: true, @default: "wire") })
        {
            var user = await RestClient.NewAsync(api);

            Assert.Null(await ByokEntryAsync(user));
            Assert.False((await KeyViewAsync(user))["offered"]!.GetValue<bool>());
            using var saved = await SaveKeyAsync(user, Key);
            Assert.Equal(HttpStatusCode.BadRequest, saved.StatusCode);
            using var chosen = await ChooseAsync(user, user.Vault, Byok.Provider);
            Assert.Equal(HttpStatusCode.BadRequest, chosen.StatusCode);
        }
    }

    [Fact]
    public async Task Checking_keys_is_limited_per_user_and_a_refused_key_that_isnt_saved_is_forgotten()
    {
        var user = await RestClient.NewAsync(Api());
        var keys = Enumerable.Range(0, AccountLimits.EmbeddingsKeyChecksPerUser + 1).Select(i => $"sk-guess-key-{i:0000}").ToList();
        foreach (var key in keys) _tensorx.Refused.Add(key);

        foreach (var key in keys.SkipLast(1))
        {
            using var refused = await SaveKeyAsync(user, key);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        var asked = _tensorx.Keys.Count;
        using var limited = await SaveKeyAsync(user, keys[^1]);
        Assert.Equal(HttpStatusCode.TooManyRequests, limited.StatusCode);
        Assert.NotNull(limited.Headers.RetryAfter);
        Assert.Equal(asked, _tensorx.Keys.Count);

        var drivers = user.Api.Services.GetRequiredService<ByokDrivers>();
        Assert.All(keys, key => Assert.Null(drivers.RefusedAt(key)));
    }

    [Theory]
    [InlineData("tensorx-byok")]
    [InlineData("an-admins-provider")]
    public async Task The_clients_for_embedding_providers_follow_no_redirect(string provider)
    {
        using var listener = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        var requests = new List<string>();
        var serving = Task.Run(async () =>
        {
            // Two connections at most: the request, and the redirect's if it were followed.
            for (var i = 0; i < 2; i++)
            {
                using var socket = await listener.AcceptSocketAsync(Ct);
                var buffer = new byte[4096];
                var n = await socket.ReceiveAsync(buffer, Ct);
                lock (requests) requests.Add(System.Text.Encoding.ASCII.GetString(buffer, 0, n).Split("\r\n")[0]);
                await socket.SendAsync(System.Text.Encoding.ASCII.GetBytes(
                    $"HTTP/1.1 307 Temporary Redirect\r\nLocation: http://127.0.0.1:{port}/elsewhere\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"), Ct);
            }

            listener.Stop();
        }, Ct);

        var client = app.PublicApi.Services.GetRequiredService<IHttpClientFactory>().CreateClient(EmbeddingDrivers.HttpClientName(provider));
        using var response = await client.PostAsync($"http://127.0.0.1:{port}/v1/embeddings", new StringContent("{}"), Ct);

        Assert.Equal(HttpStatusCode.TemporaryRedirect, response.StatusCode);
        lock (requests) Assert.Equal(["POST /v1/embeddings HTTP/1.1"], requests);
        listener.Stop();
        await Assert.ThrowsAnyAsync<Exception>(() => serving);
    }

    [Fact]
    public async Task Only_a_session_sets_the_key()
    {
        var user = await RestClient.NewAsync(Api());
        var bearer = await user.KeyAsync("agent", KeyRight.Write);

        using var byAgent = await SaveKeyAsync(user, Key, bearer);

        Assert.Equal(HttpStatusCode.Forbidden, byAgent.StatusCode);
        Assert.False((await KeyViewAsync(user))["keySaved"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_remembered_session_saves_a_key_only_with_its_password_window_open()
    {
        var time = new FakeTimeProvider(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
        var api = Api().WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.RemoveAll<TimeProvider>();
            s.AddSingleton<TimeProvider>(time);
        }));
        _apis.Add(api);
        var user = await RestClient.NewAsync(api, remember: true);
        time.Advance(TimeSpan.FromMinutes(31));

        using var closed = await SaveKeyAsync(user, Key);

        Assert.Equal(HttpStatusCode.Unauthorized, closed.StatusCode);
        Assert.Equal("password-required", (await RestClient.JsonAsync(closed))["type"]?.GetValue<string>());
        Assert.False((await KeyViewAsync(user))["keySaved"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_vault_needs_the_key_and_is_then_embedded_and_searched_with_it()
    {
        var user = await RestClient.NewAsync(Api(), "Garten");
        await user.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        using (var early = await ChooseAsync(user, "Garten", Byok.Provider))
        {
            Assert.Equal(HttpStatusCode.BadRequest, early.StatusCode);
            Assert.Equal("Save your TensorX key in Settings, External first.", await RestClient.ErrorAsync(early));
        }

        using (await SaveKeyAsync(user, Key))
        {
        }

        using var chosen = await ChooseAsync(user, "Garten", Byok.Provider);
        Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        await IndexedAsync(user);
        using var search = await user.GetAsync("/api/search?q=eggs&mode=meaning&path=/Garten");

        Assert.Equal("/Garten/hens.md", (await RestClient.JsonAsync(search))["results"]![0]!["path"]!.GetValue<string>());
        Assert.Equal(Byok.Provider, await ProviderOfAsync(user, "Garten"));
        Assert.Contains(Key, _tensorx.Keys);
    }

    [Fact]
    public async Task With_a_key_a_new_vault_starts_on_tensorx_only_when_chosen()
    {
        var user = await WithKeyAsync();

        using var chosen = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Ideen", provider = Byok.Provider });
        using var unnamed = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Import" });

        Assert.Equal(HttpStatusCode.Created, chosen.StatusCode);
        Assert.Equal(Byok.Provider, (await RestClient.JsonAsync(chosen))["embeddings"]!.GetValue<string>());
        Assert.Equal(Byok.Provider, await ProviderOfAsync(user, "Ideen"));
        Assert.Equal(HttpStatusCode.Created, unnamed.StatusCode);
        Assert.Equal("internal", (await RestClient.JsonAsync(unnamed))["embeddings"]!.GetValue<string>());
        Assert.Equal("internal", await ProviderOfAsync(user, "Import"));
        Assert.Equal("internal", await ProviderOfAsync(user, "Garten"));
    }

    [Fact]
    public async Task Replacing_the_key_reaches_the_vaults_and_removing_it_brings_them_back()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        using (var replaced = await SaveKeyAsync(user, NewKey))
        {
            Assert.Equal("0002", (await RestClient.JsonAsync(replaced))["last4"]!.GetValue<string>());
        }

        _tensorx.Keys.Clear();
        await user.CreateAsync("ducks.md", "# Ducks\n\nThe ducks swam in the pond.\n");
        await IndexedAsync(user);
        Assert.NotEmpty(_tensorx.Keys);
        Assert.All(_tensorx.Keys, k => Assert.Equal(NewKey, k));

        using var removed = await RemoveKeyAsync(user);

        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal("internal", await ProviderOfAsync(user, "Garten"));
        Assert.Null(await StoredCopyAsync(user, "Garten"));
        Assert.False((await KeyViewAsync(user))["keySaved"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Removing_the_key_during_a_re_encryption_leaves_the_vault_no_copy_that_works()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        var id = await user.VaultIdAsync();
        // The run stops after its start: the vault stays in its two-key period, where nothing writes its meta.
        catalog.RekeyFaultAt = p => p == "after-start" ? throw new InvalidOperationException("crash after the start") : Task.CompletedTask;
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => catalog.RekeyAsync(id, user.User.Id, user.UserKey, Ct));
        }
        finally
        {
            catalog.RekeyFaultAt = null;
        }

        // Opening her vaults resumes the run in the background: it is held before its finish until the key is gone.
        var removedYet = new TaskCompletionSource();
        catalog.RekeyFaultAt = p => p == "before-finish" ? removedYet.Task : Task.CompletedTask;
        try
        {
            using (var removed = await RemoveKeyAsync(user))
            {
                Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
            }
        }
        finally
        {
            removedYet.SetResult();
        }

        Assert.False((await KeyViewAsync(user))["keySaved"]!.GetValue<bool>());
        for (var until = DateTime.UtcNow.AddSeconds(10); catalog.IsRekeying(id) && DateTime.UtcNow < until; await Task.Delay(50, Ct))
        {
        }

        // Resumed here should the background not have run it; a run after a finished one only re-encrypts again.
        catalog.RekeyFaultAt = null;
        await catalog.RekeyAsync(id, user.User.Id, user.UserKey, Ct);

        Assert.Equal("internal", await ProviderOfAsync(user, "Garten"));
        Assert.Null(await StoredCopyAsync(user, "Garten"));
    }

    [Fact]
    public async Task Removing_the_key_while_byok_is_off_takes_it_out_of_the_vaults_too()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        var off = user.On(Api(byok: false));
        using (var removed = await RemoveKeyAsync(off))
        {
            Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        }

        var on = user.On(Api());
        Assert.Equal("internal", await ProviderOfAsync(on, "Garten"));
        Assert.Null(await StoredCopyAsync(on, "Garten"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task The_deletion_receipt_names_tensorx_for_a_user_with_a_key_whether_byok_is_on_or_off(bool byok)
    {
        var user = await WithKeyAsync();
        var plain = await RestClient.NewAsync(Api(byok), "Notizen");
        var api = Api(byok);
        var admin = await RestClient.NewAsync(api, vault: "Admin", role: Roles.Admin);

        async Task<string[]> ProvidersAsync(RestClient whom)
        {
            using var response = await admin.SendAsync(
                HttpMethod.Post, $"/api/admin/users/{whom.User.Id}/delete", new { password = RestClient.Password, confirm = whom.Username });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return [.. (await RestClient.JsonAsync(response))["externalProviders"]!.AsArray().Select(p => p!.GetValue<string>())];
        }

        Assert.Contains(Byok.Preset.Label!, await ProvidersAsync(user));
        // Without a key of her own, TensorX is named only while people may bring one: the text may have gone there then.
        Assert.Equal(byok, (await ProvidersAsync(plain)).Contains(Byok.Preset.Label!));
    }

    [Fact]
    public async Task Replacing_the_key_moves_no_vault_that_was_on_internal()
    {
        var user = await WithKeyAsync();

        using (await SaveKeyAsync(user, NewKey))
        {
        }

        Assert.Equal("internal", await ProviderOfAsync(user, "Garten"));
        Assert.Null(await StoredCopyAsync(user, "Garten"));
    }

    [Fact]
    public async Task The_status_tells_when_tensorx_refused_the_key()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        Assert.Null((await KeyViewAsync(user))["refusedAt"]?.GetValue<DateTimeOffset?>());
        _tensorx.Refused.Add(Key);
        await user.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        user.Api.Services.GetRequiredService<SearchIndex>().Settle();

        DateTimeOffset? refusedAt = null;
        for (var until = DateTime.UtcNow.AddSeconds(10); refusedAt is null && DateTime.UtcNow < until; await Task.Delay(50, Ct))
        {
            refusedAt = (await KeyViewAsync(user))["refusedAt"]?.GetValue<DateTimeOffset>();
        }

        Assert.NotNull(refusedAt);
    }

    [Fact]
    public async Task A_new_vault_takes_the_provider_asked_for_in_its_one_request()
    {
        var user = await WithKeyAsync();
        _tensorx.Keys.Clear();

        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Ideen", provider = "internal" });
        using var unknown = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Pläne", provider = "nowhere" });

        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        Assert.Equal("internal", (await RestClient.JsonAsync(created))["embeddings"]!.GetValue<string>());
        Assert.Null(await StoredCopyAsync(user, "Ideen"));
        var ideen = RestClient.Existing(user.Api, user.User, user.UserKey, user.Session, "Ideen");
        await ideen.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        await IndexedAsync(user);
        Assert.Empty(_tensorx.Keys);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        using var list = await user.GetAsync("/api/vaults");
        Assert.DoesNotContain((await RestClient.JsonAsync(list)).AsArray(), v => v!["name"]!.GetValue<string>() == "Pläne");
    }

    [Fact]
    public async Task A_new_vault_on_tensorx_needs_the_key()
    {
        var user = await RestClient.NewAsync(Api());

        using var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Ideen", provider = Byok.Provider });

        Assert.Equal(HttpStatusCode.BadRequest, created.StatusCode);
    }

    [Fact]
    public async Task The_key_survives_a_rename_and_a_new_user_key()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        using (var renamed = await user.SendAsync(HttpMethod.Put, "/api/vaults/Garten/name", new { name = "Beete" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, renamed.StatusCode);
        }

        using (var reencrypted = await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        Assert.Equal("0001", (await KeyViewAsync(user))["last4"]!.GetValue<string>());
        Assert.Equal(Byok.Provider, await ProviderOfAsync(user, "Beete"));
    }

    [Fact]
    public async Task A_discreet_vault_never_uses_tensorx()
    {
        var w = await HiddenWorld.NewAsync(Api());
        using (await SaveKeyAsync(w.Alice, Key))
        {
        }

        using (var chosen = await ChooseAsync(w.Alice, "Tagebuch", Byok.Provider))
        {
            Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        }

        await w.RevealAsync();
        using (var marked = await w.Alice.SendAsync(HttpMethod.Put, "/api/account/discreet/vaults/Tagebuch", new { discreet = true }))
        {
            Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        }

        Assert.Equal("internal", await ProviderOfAsync(w.Alice, "Tagebuch"));
        Assert.Null(await StoredCopyAsync(w.Alice, "Tagebuch"));
        using var again = await ChooseAsync(w.Alice, "Tagebuch", Byok.Provider);
        Assert.Equal(HttpStatusCode.BadRequest, again.StatusCode);
    }

    [Fact]
    public async Task Marking_a_vault_discreet_while_byok_is_off_takes_it_off_tensorx_for_good()
    {
        var w = await HiddenWorld.NewAsync(Api());
        using (await SaveKeyAsync(w.Alice, Key))
        {
        }

        using (await ChooseAsync(w.Alice, "Tagebuch", Byok.Provider))
        {
        }

        await w.RevealAsync();
        var off = w.Alice.On(Api(byok: false));
        using (var marked = await off.SendAsync(HttpMethod.Put, "/api/account/discreet/vaults/Tagebuch", new { discreet = true }))
        {
            Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        }

        var on = w.Alice.On(Api());
        Assert.Equal("internal", await ProviderOfAsync(on, "Tagebuch"));
        Assert.Null(await StoredCopyAsync(on, "Tagebuch"));
    }

    [Fact]
    public async Task A_hidden_discreet_vault_on_tensorx_runs_on_internal_and_loses_its_copy_on_removal()
    {
        var w = await HiddenWorld.NewAsync(Api());
        using (await SaveKeyAsync(w.Alice, Key))
        {
        }

        using (await ChooseAsync(w.Alice, "Tagebuch", Byok.Provider))
        {
        }

        // Marked discreet without passing the endpoint that takes it off TensorX (another process, before this version).
        await w.HideAsync();
        using (await w.Alice.GetAsync("/api/vaults"))
        {
        }

        var catalog = w.Api.Services.GetRequiredService<VaultCatalog>();
        var tagebuch = catalog.OpenVaults.Single(v => v.Id == w.TagebuchId);
        Assert.Equal("internal", w.Api.Services.GetRequiredService<SearchIndex>().Providers.RouteOf(tagebuch));

        using (var removed = await RemoveKeyAsync(w.Alice))
        {
            Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        }

        Assert.Null(await StoredCopyAsync(w.Alice, "Tagebuch"));
    }

    [Fact]
    public async Task A_member_cannot_put_a_shared_vault_on_tensorx()
    {
        var alice = await RestClient.NewAsync(Api(), "Gartenarbeit");
        var bob = await RestClient.NewAsync(alice.Api, "Work");
        using (await SaveKeyAsync(bob, NewKey))
        {
        }

        await alice.ShareWithAsync(bob, "garten");

        using var chosen = await ChooseAsync(bob, "garten", Byok.Provider);

        Assert.Equal(HttpStatusCode.NotFound, chosen.StatusCode);
        Assert.Equal("internal", await ProviderOfAsync(alice, "Gartenarbeit"));
        Assert.Null(await StoredCopyAsync(alice, "Gartenarbeit"));
    }

    [Fact]
    public async Task A_member_searches_a_tensorx_vault_after_consent_with_the_owners_key()
    {
        var alice = await WithKeyAsync("Gartenarbeit");
        await alice.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        var bob = await RestClient.NewAsync(alice.Api, "Work");
        var membership = await alice.ShareWithAsync(bob, "garten");
        using (await ChooseAsync(alice, "Gartenarbeit", Byok.Provider))
        {
        }

        await IndexedAsync(alice);
        using (var ok = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/provider-seen", new { provider = Byok.Provider }))
        {
            Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        }

        _tensorx.Keys.Clear();
        using var search = await bob.GetAsync("/api/search?q=eggs&mode=meaning&path=/garten");

        Assert.Equal("/garten/hens.md", (await RestClient.JsonAsync(search))["results"]![0]!["path"]!.GetValue<string>());
        Assert.Equal([Key], _tensorx.Keys);
    }

    /// <summary>Alice's shared vault Gartenarbeit on her key, Bob a member who OKed it; his search goes out with her key.</summary>
    private async Task<(RestClient Alice, RestClient Bob, string VaultId)> SharedOnHerKeyAsync()
    {
        var alice = await WithKeyAsync("Gartenarbeit");
        await alice.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        var bob = await RestClient.NewAsync(alice.Api, "Work");
        var membership = await alice.ShareWithAsync(bob, "garten");
        using (var chosen = await ChooseAsync(alice, "Gartenarbeit", Byok.Provider)) Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
        await IndexedAsync(alice);
        using (var ok = await bob.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/provider-seen", new { provider = Byok.Provider }))
            Assert.Equal(HttpStatusCode.NoContent, ok.StatusCode);
        Assert.Equal([Key], (await BobsSearchAsync(bob)).Keys);
        return (alice, bob, await alice.VaultIdAsync());
    }

    /// <summary>Bob's search in the shared vault (by meaning, or as the search box asks): the keys it went out with,
    /// and the answer.</summary>
    private async Task<(List<string?> Keys, JsonNode Answer)> BobsSearchAsync(RestClient bob, string mode = "&mode=meaning")
    {
        lock (_tensorx.Keys) _tensorx.Keys.Clear();
        using var search = await bob.GetAsync($"/api/search?q=eggs{mode}&path=/garten");
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        var answer = await RestClient.JsonAsync(search);
        lock (_tensorx.Keys) return ([.. _tensorx.Keys], answer);
    }

    /// <summary>The copy of the key in the vault's stored meta, as a member's credentials open it.</summary>
    private static async Task<string?> MembersCopyAsync(RestClient member, string vaultId)
    {
        var catalog = member.Api.Services.GetRequiredService<VaultCatalog>();
        var access = (await catalog.OpenForUserAsync(member.User.Id, member.UserKey, Ct)).Single(a => a.Id == vaultId);
        return access.Vault.OpenMeta((await catalog.Vaults.Find(d => d.Id == vaultId).FirstAsync(Ct)).Meta).EmbeddingsKey;
    }

    [Fact]
    public async Task Once_the_owner_deleted_her_account_her_key_is_neither_used_nor_kept()
    {
        var (alice, bob, vaultId) = await SharedOnHerKeyAsync();
        var drivers = alice.Api.Services.GetRequiredService<ByokDrivers>();
        Assert.Equal(Key, await MembersCopyAsync(bob, vaultId));

        using (var deleted = await alice.SendAsync(HttpMethod.Post, "/api/account/delete", new { password = RestClient.Password, confirm = alice.Username }))
            Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);

        Assert.Empty((await BobsSearchAsync(bob)).Keys);
        Assert.Null(await MembersCopyAsync(bob, vaultId));
        Assert.False(drivers.Holds(Key));
        // After a restart too.
        Assert.Empty((await BobsSearchAsync(bob.On(Api()))).Keys);
    }

    [Fact]
    public async Task While_the_owner_is_deactivated_the_members_search_by_words_and_her_key_is_kept_for_her_return()
    {
        var (alice, bob, vaultId) = await SharedOnHerKeyAsync();
        var admin = await RestClient.NewAsync(alice.Api, vault: "Admin", role: Roles.Admin);
        var accounts = alice.Api.Services.GetRequiredService<Admin>();
        Assert.True(await accounts.SetActiveAsync(admin.User, alice.User.Id, false, Ct));

        var (keys, answer) = await BobsSearchAsync(bob, mode: "");
        Assert.Empty(keys);
        Assert.Equal("/garten/hens.md", answer["results"]![0]!["path"]!.GetValue<string>());
        Assert.StartsWith("Ranked by words only", answer["notice"]!.GetValue<string>(), StringComparison.Ordinal);
        Assert.Empty((await BobsSearchAsync(bob.On(Api()))).Keys);

        Assert.True(await accounts.SetActiveAsync(admin.User, alice.User.Id, true, Ct));
        Assert.Equal(Key, await MembersCopyAsync(bob, vaultId));
        Assert.Equal([Key], (await BobsSearchAsync(bob)).Keys);
    }

    [Fact]
    public async Task The_key_never_appears_in_answers_or_the_log()
    {
        var user = await WithKeyAsync();
        using (await ChooseAsync(user, "Garten", Byok.Provider))
        {
        }

        await user.CreateAsync("hens.md", "# Hens\n\nThe hens laid eggs today.\n");
        await IndexedAsync(user);

        foreach (var path in new[] { "/api/account/embeddings-key", "/api/embeddings", "/api/vaults", "/api/search?q=eggs&mode=meaning" })
        {
            using var response = await user.GetAsync(path);
            Assert.DoesNotContain(Key, await response.Content.ReadAsStringAsync(Ct), StringComparison.Ordinal);
        }

        Assert.DoesNotContain(_log.Lines, l => l.Contains(Key, StringComparison.Ordinal));
    }
}
