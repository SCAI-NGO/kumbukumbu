// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Curl;
using Kumbu.Server.OAuth;
using Kumbu.Server.Tests.OAuth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>Fetch keys unreadable at rest (fetch keys at rest design, ADR 0071): her sites under her fetch key, which her
/// sessions open with the user key and each app that may fetch with its own slot; the preview's sites move at her next visit.</summary>
[Collection("app")]
public sealed class FetchKeysTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Callback = "https://claude.test/cb";

    /// <summary>A fetch from her one site, localhost: past the sites, the next refusal is the address check.</summary>
    private const string Fetch = "curl https://localhost/api/health";

    private const string PastTheSites = "resolves to no public address";
    private const string Locked = "curl: this app can use your saved sites once you open Kumbu² again: https://kumbu.test/settings/fetching (if it still can't after that, it needs a new API key or connection)";
    private const string Token = "glsa_secret-token-value-3f2a";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _apis = [];

    private readonly string _curlKey = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    private WebApplicationFactory<Program> Api()
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Curl:Enabled", "true");
            b.UseSetting("Kumbu:Curl:Key", _curlKey);
        });
        _apis.Add(api);
        return api;
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    private static IMongoDatabase Db(RestClient user) => user.Api.Services.GetRequiredService<IMongoDatabase>();

    private static IMongoCollection<UserDocument> Users(RestClient user) => Db(user).GetCollection<UserDocument>("users");

    private static IMongoCollection<ApiKeyDocument> Keys(RestClient user) => Db(user).GetCollection<ApiKeyDocument>(ApiKeys.CollectionName);

    private static IMongoCollection<ConnectionDocument> ConnectionDocs(RestClient user) => Db(user).GetCollection<ConnectionDocument>(Connections.CollectionName);

    private static async Task AllowLocalhostAsync(RestClient user)
    {
        using var added = await user.SendAsync(HttpMethod.Post, "/api/account/fetch-sites", new { hosts = new[] { "localhost" }, headers = new[] { new { name = "Authorization", prefix = "Bearer", value = Token } } });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
    }

    private static async Task<(string Key, string Id)> NewKeyAsync(RestClient user, bool mayFetch)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "write" }, mayFetch });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await RestClient.JsonAsync(created);
        return (json["key"]!.GetValue<string>(), json["apiKey"]!["id"]!.GetValue<string>());
    }

    /// <summary>Opening Settings → Fetching from the web, which settles her fetch keys.</summary>
    private static async Task OpenSettingsAsync(RestClient user)
    {
        using var list = await user.GetAsync("/api/account/fetch-sites");
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
    }

    [Fact]
    public async Task Her_sites_are_sealed_under_her_fetch_key_which_only_her_user_key_opens()
    {
        var user = await RestClient.NewAsync(Api());

        await AllowLocalhostAsync(user);

        var doc = await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct);
        Assert.Null(doc.PreviewFetchSites);
        Assert.NotNull(doc.FetchSitesSealed);
        var fetchKey = FetchKeys.Open(user.User.Id, user.UserKey, doc.FetchKey, out _);
        Assert.NotNull(fetchKey);
        Assert.Null(FetchKeys.Open(user.User.Id, RandomNumberGenerator.GetBytes(32), doc.FetchKey, out _));
        // The database and the curl key together: nothing.
        Assert.ThrowsAny<CryptographicException>(() => VaultCrypto.Open(CurlKey.Derive(Convert.FromBase64String(_curlKey), user.User.Id), doc.FetchSitesSealed!, $"fetch-sites:{user.User.Id}"));
        Assert.Equal(Token, JsonDocument.Parse(VaultCrypto.Open(fetchKey!, doc.FetchSitesSealed!, $"fetch-sites:{user.User.Id}")).RootElement[0].GetProperty("Headers")[0].GetProperty("Value").GetString());
    }

    [Fact]
    public async Task A_key_made_to_fetch_opens_her_sites_through_its_slot()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);

        var (key, id) = await NewKeyAsync(user, mayFetch: true);

        var doc = await Keys(user).Find(k => k.Id == id).FirstAsync(Ct);
        Assert.NotNull(doc.FetchPublicKey);
        Assert.NotNull(doc.FetchSlot);
        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_key_switched_on_later_gets_its_slot_without_a_new_key_and_loses_it_when_switched_off()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (key, id) = await NewKeyAsync(user, mayFetch: false);
        Assert.Null((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);

        using (var on = await user.SendAsync(HttpMethod.Put, $"/api/keys/{id}/fetch", new { mayFetch = true })) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);

        Assert.NotNull((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);
        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);

        using (var off = await user.SendAsync(HttpMethod.Put, $"/api/keys/{id}/fetch", new { mayFetch = false })) Assert.Equal(HttpStatusCode.NoContent, off.StatusCode);

        var after = await Keys(user).Find(k => k.Id == id).FirstAsync(Ct);
        Assert.Null(after.FetchSlot);
        Assert.False(after.MayFetch);
    }

    [Fact]
    public async Task A_flag_planted_in_the_database_reaches_no_site_with_her_keys()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (key, id) = await NewKeyAsync(user, mayFetch: false);

        await Keys(user).UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Set(k => k.MayFetch, true), cancellationToken: Ct);

        Assert.Equal(Locked, (await user.ShAsync(Fetch, key)).Text);
    }

    [Fact]
    public async Task A_key_no_pin_vouches_for_is_refused_the_switch_and_what_it_shows_changes_nothing()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (key, id) = await NewKeyAsync(user, mayFetch: false);
        // As a key from before pins, or one from before 1.0.0: no pin.
        await Keys(user).UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Unset(k => k.FetchPin), cancellationToken: Ct);

        using (var on = await user.SendAsync(HttpMethod.Put, $"/api/keys/{id}/fetch", new { mayFetch = true }))
        {
            Assert.Equal(HttpStatusCode.Conflict, on.StatusCode);
            Assert.Equal(FetchKeys.KeyNotPinned, (await RestClient.JsonAsync(on))["error"]!.GetValue<string>());
        }

        Assert.False((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).MayFetch);
        await user.ShAsync(Fetch, key);
        await OpenSettingsAsync(user);
        Assert.Null((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);
    }

    /// <summary>What someone who writes the database does with a key string of his own: the record answers to it, under
    /// the same id.</summary>
    private static UpdateDefinition<ApiKeyDocument> AnswersTo(string his, ApiKeyDocument doc) =>
        Builders<ApiKeyDocument>.Update
            .Set(k => k.Lookup, VaultCrypto.Derive(his, "kumbu/v1/api-key-lookup", []))
            .Set(k => k.Writer, VaultCrypto.Seal(VaultCrypto.Derive(his, "kumbu/v1/api-key-writer", []), Encoding.UTF8.GetBytes("agent"), $"api-key:{doc.Id}:writer"));

    /// <summary>ADR 0170: the pin over an empty key, which 1.0.0's first builds wrote at her switch and trusted the next key
    /// the server saw the app show, vouches for nothing. An API key answers to whatever its record's lookup says, so the
    /// server "sees" a key of whoever writes the database.</summary>
    [Fact]
    public async Task A_key_of_his_that_the_server_saw_gets_no_slot_where_a_pin_of_no_key_stands()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (_, id) = await NewKeyAsync(user, mayFetch: false);
        var genuine = await Keys(user).Find(k => k.Id == id).FirstAsync(Ct);
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.MayFetch, true).Unset(k => k.FetchPublicKey).Unset(k => k.FetchSlot)
                .Set(k => k.FetchPin, FetchKeys.Pin(await FetchKeyAsync(user), user.User.Id, "key", id, [])),
            cancellationToken: Ct);

        var his = Secrets.New(ApiKeys.KeyPrefix);
        await Keys(user).UpdateOneAsync(k => k.Id == id, AnswersTo(his, genuine), cancellationToken: Ct);
        await user.ShAsync(Fetch, his);
        await Keys(user).UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Set(k => k.Lookup, genuine.Lookup).Set(k => k.Writer, genuine.Writer), cancellationToken: Ct);
        using (var pair = FetchKeys.ApiKeyPair(id, his)) Assert.Equal(pair.PublicKey, (await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchPublicKey);

        await OpenSettingsAsync(user);

        Assert.Null((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);
    }

    [Fact]
    public async Task An_app_that_showed_no_key_before_the_previews_sites_move_is_pinned_to_none()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user, mayFetch: true);
        Site[] preview = [new("s1", ["localhost"], [], null, DateTime.UnixEpoch, [])];
        await Users(user).UpdateOneAsync(
            u => u.Id == user.User.Id,
            Builders<UserDocument>.Update
                .Set(u => u.PreviewFetchSites, VaultCrypto.Seal(CurlKey.Derive(Convert.FromBase64String(_curlKey), user.User.Id), JsonSerializer.SerializeToUtf8Bytes(preview), $"fetch-sites:{user.User.Id}"))
                .Unset(u => u.FetchKey).Unset(u => u.FetchSitesSealed),
            cancellationToken: Ct);
        await Keys(user).UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Unset(k => k.FetchPublicKey).Unset(k => k.FetchSlot).Unset(k => k.FetchPin), cancellationToken: Ct);

        await OpenSettingsAsync(user);

        Assert.Null((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchPin);
        Assert.Equal(Locked, (await user.ShAsync(Fetch, key)).Text);
        await OpenSettingsAsync(user);
        Assert.Null((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);
    }

    [Fact]
    public async Task An_older_copy_of_the_previews_sites_put_back_makes_no_planted_key_trusted()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (_, id) = await NewKeyAsync(user, mayFetch: true);
        var planted = FetchKeys.NewPrivate();
        Site[] preview = [new("s1", ["localhost"], [], null, DateTime.UnixEpoch, [])];
        await Users(user).UpdateOneAsync(
            u => u.Id == user.User.Id,
            Builders<UserDocument>.Update
                .Set(u => u.PreviewFetchSites, VaultCrypto.Seal(CurlKey.Derive(Convert.FromBase64String(_curlKey), user.User.Id), JsonSerializer.SerializeToUtf8Bytes(preview), $"fetch-sites:{user.User.Id}"))
                .Unset(u => u.FetchSitesSealed),
            cancellationToken: Ct);
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, FetchKeys.PublicOf(planted)).Unset(k => k.FetchSlot).Unset(k => k.FetchPin),
            cancellationToken: Ct);

        using (var session = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, session.StatusCode);

        Assert.Null((await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct)).PreviewFetchSites);
        Assert.False(Opens((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot, planted, user.User.Id, "key", id));
    }

    [Fact]
    public async Task Removing_her_fetch_key_makes_no_planted_key_trusted()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (_, id) = await NewKeyAsync(user, mayFetch: true);
        var planted = FetchKeys.NewPrivate();
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, FetchKeys.PublicOf(planted)).Unset(k => k.FetchSlot).Unset(k => k.FetchPin),
            cancellationToken: Ct);
        await Users(user).UpdateOneAsync(u => u.Id == user.User.Id, Builders<UserDocument>.Update.Unset(u => u.FetchKey), cancellationToken: Ct);

        // Saving a site makes her a new fetch key, and settles.
        await AllowLocalhostAsync(user);
        using (var session = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, session.StatusCode);

        Assert.False(Opens((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot, planted, user.User.Id, "key", id));
    }

    /// <summary>Whether <paramref name="slot"/> opens with <paramref name="fetchPrivate"/>, as an attacker holding it would try.</summary>
    private static bool Opens(byte[]? slot, byte[] fetchPrivate, string userId, string kind, string id)
    {
        if (slot is null) return false;
        using var pair = FetchKeys.PairOf(fetchPrivate);
        try
        {
            MemberSlotCrypto.UnwrapFor("kumbu/v1/fetch-slot", pair, slot, $"fetch-slot:{userId}:{kind}:{id}");
            return true;
        }
        catch (CryptographicException)
        {
            return false;
        }
    }

    [Fact]
    public async Task A_public_key_planted_on_a_key_gets_no_slot_that_its_private_key_opens()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (_, id) = await NewKeyAsync(user, mayFetch: true);
        // S10-03: someone who writes the database swaps in his own key pair and takes the slot away.
        var planted = FetchKeys.NewPrivate();
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, FetchKeys.PublicOf(planted)).Unset(k => k.FetchSlot).Unset(k => k.FetchPin),
            cancellationToken: Ct);

        using (var session = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        await OpenSettingsAsync(user);

        Assert.False(Opens((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot, planted, user.User.Id, "key", id));
    }

    [Fact]
    public async Task A_public_key_planted_on_a_connection_gets_no_slot_that_its_private_key_opens()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        var (_, id) = await ConnectAsync(api, user);
        var planted = FetchKeys.NewPrivate();
        await ConnectionDocs(user).UpdateOneAsync(
            c => c.Id == id,
            Builders<ConnectionDocument>.Update.Set(c => c.FetchPublicKey, FetchKeys.PublicOf(planted)).Unset(c => c.FetchSlot).Unset(c => c.FetchPin),
            cancellationToken: Ct);

        using (var session = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, session.StatusCode);
        await OpenSettingsAsync(user);

        Assert.False(Opens((await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct)).FetchSlot, planted, user.User.Id, "connection", id));
    }

    [Fact]
    public async Task A_hybrid_keys_p256_half_planted_alone_gets_no_p256_slot_and_the_key_puts_itself_right()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (key, id) = await NewKeyAsync(user, mayFetch: true);
        var genuine = (await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchPublicKey!;
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, genuine[..MemberSlotCrypto.PublicKeySize]).Unset(k => k.FetchSlot),
            cancellationToken: Ct);

        await OpenSettingsAsync(user);

        var slot = (await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot;
        Assert.True(slot is null || MemberSlotCrypto.AlgorithmOf(slot) != MemberSlotCrypto.P256);
        // Its next fetch records its own key again, and her next visit wraps a hybrid slot to it.
        Assert.Equal(Locked, (await user.ShAsync(Fetch, key)).Text);
        await OpenSettingsAsync(user);
        var after = await Keys(user).Find(k => k.Id == id).FirstAsync(Ct);
        Assert.Equal(genuine, after.FetchPublicKey);
        Assert.Equal(MemberSlotCrypto.Hybrid, after.FetchSlot![0]);
        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_previews_sites_serve_her_apps_until_her_next_visit_moves_them_under_her_fetch_key()
    {
        var user = await RestClient.NewAsync(Api());
        var (key, id) = await NewKeyAsync(user, mayFetch: true);
        // Her sites as 0.8.0 kept them, and her key as 0.8.0 made it.
        Site[] preview = [new("s1", ["localhost"], [], null, DateTime.UnixEpoch, [new SiteHeader("h1", "Authorization", "Bearer", Token)])];
        await Users(user).UpdateOneAsync(
            u => u.Id == user.User.Id,
            Builders<UserDocument>.Update
                .Set(u => u.PreviewFetchSites, VaultCrypto.Seal(CurlKey.Derive(Convert.FromBase64String(_curlKey), user.User.Id), JsonSerializer.SerializeToUtf8Bytes(preview), $"fetch-sites:{user.User.Id}"))
                .Unset(u => u.FetchKey).Unset(u => u.FetchSitesSealed),
            cancellationToken: Ct);
        await Keys(user).UpdateOneAsync(k => k.Id == id, Builders<ApiKeyDocument>.Update.Unset(k => k.FetchPublicKey).Unset(k => k.FetchSlot), cancellationToken: Ct);

        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);

        // Loading the web app with her session is a visit.
        using (var session = await user.GetAsync("/api/session")) Assert.Equal(HttpStatusCode.OK, session.StatusCode);

        var doc = await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct);
        Assert.Null(doc.PreviewFetchSites);
        Assert.NotNull(doc.FetchSitesSealed);
        Assert.NotNull((await Keys(user).Find(k => k.Id == id).FirstAsync(Ct)).FetchSlot);
        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);
        using var list = await user.GetAsync("/api/account/fetch-sites");
        Assert.Equal("localhost", (await RestClient.JsonAsync(list))["sites"]![0]!["hosts"]![0]!.GetValue<string>());
    }

    [Fact]
    public async Task Re_encrypting_seals_her_fetch_key_again_and_her_sites_stay_hers()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var before = FetchKeys.Open(user.User.Id, user.UserKey, (await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct)).FetchKey, out _);

        using (var reencrypted = await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        var newKey = (await user.Api.Services.GetRequiredService<Sessions>().ResolveAsync(user.Session, Ct, touch: false))!.Value.UserKey;
        var sealedKey = (await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct)).FetchKey;
        Assert.Null(FetchKeys.Open(user.User.Id, user.UserKey, sealedKey, out _));
        Assert.Equal(before, FetchKeys.Open(user.User.Id, newKey, sealedKey, out _));
        using var list = await user.GetAsync("/api/account/fetch-sites");
        var json = await RestClient.JsonAsync(list);
        Assert.False(json["unopenable"]!.GetValue<bool>());
        Assert.Equal("localhost", json["sites"]![0]!["hosts"]![0]!.GetValue<string>());
    }

    [Fact]
    public async Task Re_encrypting_keeps_her_apps_keys_pinned()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        // A connection outlives the re-encryption (only its tokens go), an API key doesn't.
        var (_, id) = await ConnectAsync(api, user);
        using (var reencrypted = await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        var planted = FetchKeys.NewPrivate();
        await ConnectionDocs(user).UpdateOneAsync(
            c => c.Id == id,
            Builders<ConnectionDocument>.Update.Set(c => c.FetchPublicKey, FetchKeys.PublicOf(planted)).Unset(c => c.FetchSlot).Unset(c => c.FetchPin),
            cancellationToken: Ct);
        await OpenSettingsAsync(user);

        Assert.False(Opens((await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct)).FetchSlot, planted, user.User.Id, "connection", id));
    }

    // ---- Connections ----

    private static async Task<(OAuthFlow Flow, string Id)> ConnectAsync(WebApplicationFactory<Program> api, RestClient user)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        using (var on = await user.SendAsync(HttpMethod.Put, $"/api/connections/{id}/fetch", new { mayFetch = true })) Assert.Equal(HttpStatusCode.NoContent, on.StatusCode);
        var flow = await OAuthFlow.StartAsync(api, user, id, await OAuthFlow.RegisterAsync(api, Callback), Callback);
        await flow.AllowAsync();
        return (flow, id);
    }

    private static async Task<(string Access, string Refresh)> PairAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await RestClient.JsonAsync(response);
        return (json["access_token"]!.GetValue<string>(), json["refresh_token"]!.GetValue<string>());
    }

    private static async Task<string> ConnectionShAsync(WebApplicationFactory<Program> api, string id, string token, string command)
    {
        var transport = new ModelContextProtocol.Client.HttpClientTransport(
            new ModelContextProtocol.Client.HttpClientTransportOptions
            {
                Endpoint = new Uri(api.Server.BaseAddress, $"mcp/c/{id}"),
                AdditionalHeaders = new Dictionary<string, string> { ["Authorization"] = $"Bearer {token}" },
            },
            api.CreateClient(),
            Microsoft.Extensions.Logging.Abstractions.NullLoggerFactory.Instance,
            ownsHttpClient: false);
        await using var client = await ModelContextProtocol.Client.McpClient.CreateAsync(transport, cancellationToken: Ct);
        var result = await client.CallToolAsync("sh", new Dictionary<string, object?> { ["command"] = command }, cancellationToken: Ct);
        return Assert.IsType<ModelContextProtocol.Protocol.TextContentBlock>(Assert.Single(result.Content)).Text;
    }

    [Fact]
    public async Task A_connection_carries_its_key_pair_from_code_to_tokens_and_across_a_refresh()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        var (flow, id) = await ConnectAsync(api, user);
        var publicKey = (await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct)).FetchPublicKey;
        Assert.NotNull(publicKey);
        Assert.NotNull((await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct)).FetchSlot);

        var (access, refresh) = await PairAsync(await flow.TokenAsync());
        Assert.Contains(PastTheSites, await ConnectionShAsync(api, id, access, Fetch), StringComparison.Ordinal);

        var (renewed, _) = await PairAsync(await flow.RefreshAsync(refresh));

        var after = await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct);
        Assert.Equal(publicKey, after.FetchPublicKey);
        Assert.NotNull(after.FetchSlot);
        Assert.Contains(PastTheSites, await ConnectionShAsync(api, id, renewed, Fetch), StringComparison.Ordinal);
        // Spent, the refresh token carries nothing any more.
        var tokens = Db(user).GetCollection<OAuthTokenDocument>(OAuthTokens.CollectionName);
        Assert.Null((await tokens.Find(t => t.ConnectionId == id && t.UsedAt != null && t.Kind == "refresh").FirstAsync(Ct)).FetchPrivate);
    }

    [Fact]
    public async Task A_connection_whose_tokens_lost_their_key_pair_is_refused_the_switch_and_needs_connecting_again()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        var (flow, id) = await ConnectAsync(api, user);
        var (_, refresh) = await PairAsync(await flow.TokenAsync());
        // As a connection authorised by 0.8.0, or one whose tokens' key pair no longer opens: its refresh makes a new key
        // pair, which no pin vouches for, as the server holds no fetch key of hers then.
        var tokens = Db(user).GetCollection<OAuthTokenDocument>(OAuthTokens.CollectionName);
        await tokens.UpdateManyAsync(t => t.ConnectionId == id, Builders<OAuthTokenDocument>.Update.Unset(t => t.FetchPrivate), cancellationToken: Ct);
        await ConnectionDocs(user).UpdateOneAsync(c => c.Id == id, Builders<ConnectionDocument>.Update.Unset(c => c.FetchPublicKey).Unset(c => c.FetchSlot).Unset(c => c.FetchPin), cancellationToken: Ct);

        var (access, _) = await PairAsync(await flow.RefreshAsync(refresh));
        Assert.NotNull((await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct)).FetchPublicKey);
        await OpenSettingsAsync(user);
        Assert.Equal(Locked, await ConnectionShAsync(api, id, access, Fetch));

        using (var on = await user.SendAsync(HttpMethod.Put, $"/api/connections/{id}/fetch", new { mayFetch = true }))
        {
            Assert.Equal(HttpStatusCode.Conflict, on.StatusCode);
            Assert.Equal(FetchKeys.ConnectionNotPinned, (await RestClient.JsonAsync(on))["error"]!.GetValue<string>());
        }

        await OpenSettingsAsync(user);
        var after = await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct);
        Assert.Null(after.FetchSlot);
        // A switch that can give nothing doesn't stay on.
        Assert.False(after.MayFetch);
    }

    /// <summary>Her fetch key, opened with her user key, as a test wraps it by hand.</summary>
    private static async Task<byte[]> FetchKeyAsync(RestClient user) =>
        FetchKeys.Open(user.User.Id, user.UserKey, (await Users(user).Find(u => u.Id == user.User.Id).FirstAsync(Ct)).FetchKey, out _)!;

    private static byte[] P256Slot(byte[] publicKey, byte[] fetchKey, string userId, string kind, string id) =>
        MemberSlotCrypto.WrapP256PendingFor("kumbu/v1/fetch-slot", publicKey, fetchKey, $"fetch-slot:{userId}:{kind}:{id}");

    [Fact]
    public async Task A_new_key_and_a_new_connection_get_hybrid_slots()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        var (_, keyId) = await NewKeyAsync(user, mayFetch: true);
        var (_, connectionId) = await ConnectAsync(api, user);

        var key = await Keys(user).Find(k => k.Id == keyId).FirstAsync(Ct);
        var connection = await ConnectionDocs(user).Find(c => c.Id == connectionId).FirstAsync(Ct);
        Assert.Equal(MemberSlotCrypto.HybridPublicKeySize, key.FetchPublicKey!.Length);
        Assert.Equal(MemberSlotCrypto.Hybrid, key.FetchSlot![0]);
        Assert.Equal(MemberSlotCrypto.HybridPublicKeySize, connection.FetchPublicKey!.Length);
        Assert.Equal(MemberSlotCrypto.Hybrid, connection.FetchSlot![0]);
    }

    [Fact]
    public async Task A_keys_p256_slot_moves_to_hybrid_at_its_next_fetch()
    {
        var user = await RestClient.NewAsync(Api());
        await AllowLocalhostAsync(user);
        var (key, id) = await NewKeyAsync(user, mayFetch: true);
        // As before ADR 0149: the P-256 public key alone, and a slot wrapped to it.
        byte[] p256;
        using (var pair = FetchKeys.ApiKeyPair(id, key)) p256 = MemberSlotCrypto.PublicOf(pair.Ec);
        await Keys(user).UpdateOneAsync(
            k => k.Id == id,
            Builders<ApiKeyDocument>.Update.Set(k => k.FetchPublicKey, p256).Set(k => k.FetchSlot, P256Slot(p256, await FetchKeyAsync(user), user.User.Id, "key", id)),
            cancellationToken: Ct);

        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);

        var moved = await Keys(user).Find(k => k.Id == id).FirstAsync(Ct);
        Assert.Equal(MemberSlotCrypto.HybridPublicKeySize, moved.FetchPublicKey!.Length);
        Assert.Equal(MemberSlotCrypto.Hybrid, moved.FetchSlot![0]);
        Assert.Contains(PastTheSites, (await user.ShAsync(Fetch, key)).Text, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_connections_p256_slot_moves_at_its_refresh_and_the_agent_keeps_fetching()
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        await AllowLocalhostAsync(user);
        var (flow, id) = await ConnectAsync(api, user);
        var (access, refresh) = await PairAsync(await flow.TokenAsync());
        // As before ADR 0149: the tokens carry the P-256 scalar alone, the connection names its public key and its slot is wrapped to it.
        var tokens = Db(user).GetCollection<OAuthTokenDocument>(OAuthTokens.CollectionName);
        byte[]? scalar = null;
        foreach (var (kind, token) in new[] { ("access", access), ("refresh", refresh) })
        {
            var record = await tokens.Find(t => t.ConnectionId == id && t.Kind == kind && t.UsedAt == null && t.RevokedAt == null).FirstAsync(Ct);
            var opened = FetchKeys.OpenPrivate(record.Id, token, record.FetchPrivate)!;
            Assert.Equal(32 + MemberSlotCrypto.KemSeedSize, opened.Length);
            scalar ??= opened[..32];
            await tokens.UpdateOneAsync(t => t.Id == record.Id, Builders<OAuthTokenDocument>.Update.Set(t => t.FetchPrivate, FetchKeys.SealPrivate(record.Id, token, scalar)), cancellationToken: Ct);
        }

        var p256 = FetchKeys.PublicOf(scalar!);
        Assert.Equal(MemberSlotCrypto.PublicKeySize, p256.Length);
        await ConnectionDocs(user).UpdateOneAsync(
            c => c.Id == id,
            Builders<ConnectionDocument>.Update.Set(c => c.FetchPublicKey, p256).Set(c => c.FetchSlot, P256Slot(p256, await FetchKeyAsync(user), user.User.Id, "connection", id)),
            cancellationToken: Ct);
        Assert.Contains(PastTheSites, await ConnectionShAsync(api, id, access, Fetch), StringComparison.Ordinal);

        var (renewed, _) = await PairAsync(await flow.RefreshAsync(refresh));

        // Moved in the refresh's own write, without her visit.
        var after = await ConnectionDocs(user).Find(c => c.Id == id).FirstAsync(Ct);
        Assert.Equal(MemberSlotCrypto.HybridPublicKeySize, after.FetchPublicKey!.Length);
        Assert.Equal(p256, after.FetchPublicKey[..MemberSlotCrypto.PublicKeySize]);
        Assert.Equal(MemberSlotCrypto.Hybrid, after.FetchSlot![0]);
        Assert.Contains(PastTheSites, await ConnectionShAsync(api, id, renewed, Fetch), StringComparison.Ordinal);
    }
}
