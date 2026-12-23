// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Curl;
using Kumbu.Server.OAuth;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.OAuth;
using Kumbu.Server.Vaults;
using Kumbu.Server.Zotero;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Zotero;

/// <summary>A person's Zotero key at rest (Zotero items design §5.1): sealed under a Zotero key of its own, which her user key
/// opens and each of her apps through a slot of its own, and which reaches nothing of her fetch key.</summary>
[Collection("app")]
public sealed class ZoteroKeysTests(KumbuAppFactory app)
{
    private const string ApiKey = "P9NiFoyLeZu2bZNvvuQPDWsd";
    private const string Callback = "https://claude.test/cb";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // A name no id or hash in hex can hold by chance, as "ada" can.
    private static readonly Kumbu.Core.Zotero.ZoteroKey Info = new(475425, "zotero-reader", true, true, true, false, []);

    private ZoteroKeys Zotero => app.PublicApi.Services.GetRequiredService<ZoteroKeys>();

    private IMongoDatabase Db => app.PublicApi.Services.GetRequiredService<IMongoDatabase>();

    private VaultCatalog Catalog => app.PublicApi.Services.GetRequiredService<VaultCatalog>();

    private IMongoCollection<ApiKeyDocument> Keys => Db.GetCollection<ApiKeyDocument>(ApiKeys.CollectionName);

    private IMongoCollection<ConnectionDocument> ConnectionDocs => Db.GetCollection<ConnectionDocument>(Connections.CollectionName);

    private static async Task<(string Key, string Id)> NewKeyAsync(RestClient user)
    {
        using var created = await user.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var json = await RestClient.JsonAsync(created);
        return (json["key"]!.GetValue<string>(), json["apiKey"]!["id"]!.GetValue<string>());
    }

    private async Task<RequestCaller> AgentAsync(RestClient user, string key, string id) =>
        await RequestCaller.ForApiKeyAsync(new ResolvedApiKey(user.User, id, "agent"), key, Catalog, Ct);

    [Fact]
    public async Task Key_sealed_not_in_clear()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        await NewKeyAsync(user);

        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        var clear = Encoding.UTF8.GetBytes(ApiKey);
        var userDoc = await Db.GetCollection<BsonDocument>("users").Find(new BsonDocument("_id", user.User.Id)).FirstAsync(Ct);
        Assert.True(userDoc.Contains("zoteroKey"));
        Assert.True(userDoc.Contains("zotero"));
        Assert.False(Contains(userDoc.ToBson(), clear));
        Assert.False(Contains(userDoc.ToBson(), Encoding.UTF8.GetBytes(Info.Username)));
        foreach (var key in await Db.GetCollection<BsonDocument>(ApiKeys.CollectionName).Find(new BsonDocument("user", user.User.Id)).ToListAsync(Ct))
        {
            Assert.True(key.Contains("zoteroSlot"));
            Assert.False(Contains(key.ToBson(), clear));
        }

        Assert.Equal(ApiKey, await Zotero.ForSessionAsync(user.User.Id, user.UserKey, Ct));
        Assert.Null(await Zotero.ForSessionAsync(user.User.Id, new byte[32], Ct));
    }

    [Fact]
    public async Task Agent_key_opens_its_slot()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        var (key, id) = await NewKeyAsync(user);

        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        Assert.Equal(ApiKey, await Zotero.ForCallerAsync(await AgentAsync(user, key, id), Ct));
        // Another person's key opens nothing of hers.
        var other = await RestClient.NewAsync(app.PublicApi);
        var (otherKey, otherId) = await NewKeyAsync(other);
        Assert.Null(await Zotero.ForCallerAsync(await AgentAsync(other, otherKey, otherId), Ct));
    }

    [Fact]
    public async Task Agent_key_made_after_connect_gets_slot()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        var (key, id) = await NewKeyAsync(user);

        Assert.NotNull((await Keys.Find(k => k.Id == id).FirstAsync(Ct)).ZoteroSlot);
        Assert.Equal(ApiKey, await Zotero.ForCallerAsync(await AgentAsync(user, key, id), Ct));
    }

    [Fact]
    public async Task Connection_made_after_connect_gets_slot_and_keeps_it_across_a_refresh()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);
        using var created = await user.SendAsync(HttpMethod.Post, "/api/connections", new { name = "claude", vaults = new Dictionary<string, string> { [user.Vault] = "write" } });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var id = (await RestClient.JsonAsync(created))["id"]!.GetValue<string>();
        var flow = await OAuthFlow.StartAsync(app.PublicApi, user, id, await OAuthFlow.RegisterAsync(app.PublicApi, Callback), Callback);
        await flow.AllowAsync();

        Assert.NotNull((await ConnectionDocs.Find(c => c.Id == id).FirstAsync(Ct)).ZoteroSlot);
        using var token = await flow.TokenAsync();
        var access = (await RestClient.JsonAsync(token))["access_token"]!.GetValue<string>();
        var refresh = (await RestClient.JsonAsync(token))["refresh_token"]!.GetValue<string>();
        Assert.Equal(ApiKey, await Zotero.ForCallerAsync(await ConnectionAsync(flow, access), Ct));

        using var renewed = await flow.RefreshAsync(refresh);
        var renewedAccess = (await RestClient.JsonAsync(renewed))["access_token"]!.GetValue<string>();
        Assert.Equal(ApiKey, await Zotero.ForCallerAsync(await ConnectionAsync(flow, renewedAccess), Ct));
    }

    private async Task<RequestCaller> ConnectionAsync(OAuthFlow flow, string access)
    {
        var resolved = (await app.PublicApi.Services.GetRequiredService<OAuthTokens>().ResolveAccessAsync(access, flow.ConnectionId, flow.Resource, Ct)).Connection!;
        return (await RequestCaller.ForConnectionAsync(resolved, access, Catalog, Ct))!;
    }

    [Fact]
    public async Task Slot_gives_no_fetch_sites()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        var (key, id) = await NewKeyAsync(user);

        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        var doc = await Keys.Find(k => k.Id == id).FirstAsync(Ct);
        Assert.Null(doc.FetchSlot);
        using var pair = FetchKeys.ApiKeyPair(id, key);
        var zoteroKey = ZoteroKeys.OpenSlot(pair, doc.ZoteroSlot, user.User.Id, FetchKeys.KeyKind, id);
        Assert.NotNull(zoteroKey);
        var fetchKey = await app.PublicApi.Services.GetRequiredService<FetchKeys>().OpenAsync(user.User.Id, user.UserKey, Ct);
        Assert.NotNull(fetchKey);
        Assert.NotEqual(fetchKey, zoteroKey);
        // Its slot is no fetch slot: read as one, it doesn't open.
        Assert.ThrowsAny<System.Security.Cryptography.CryptographicException>(() =>
            Kumbu.Core.Crypto.MemberSlotCrypto.UnwrapFor("kumbu/v1/fetch-slot", pair, doc.ZoteroSlot!, $"fetch-slot:{user.User.Id}:key:{id}"));
    }

    [Fact]
    public async Task Disconnect_forgets()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        var (key, id) = await NewKeyAsync(user);
        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        await Zotero.ClearAsync(user.User.Id, Ct);

        Assert.Null(await Zotero.ForSessionAsync(user.User.Id, user.UserKey, Ct));
        Assert.Null(await Zotero.ForCallerAsync(await AgentAsync(user, key, id), Ct));
        var userDoc = await Db.GetCollection<BsonDocument>("users").Find(new BsonDocument("_id", user.User.Id)).FirstAsync(Ct);
        Assert.False(userDoc.Contains("zoteroKey"));
        Assert.False(userDoc.Contains("zotero"));
        Assert.Null((await Keys.Find(k => k.Id == id).FirstAsync(Ct)).ZoteroSlot);
    }

    [Fact]
    public async Task A_new_password_keeps_the_key()
    {
        var user = await RestClient.NewAsync(app.PublicApi);
        await Zotero.SetAsync(user.User.Id, user.UserKey, ApiKey, Info, Ct);

        var stored = await Db.GetCollection<UserDocument>("users").Find(u => u.Id == user.User.Id).Project(u => u.ZoteroKey).FirstAsync(Ct);

        var prepared = await app.PublicApi.Services.GetRequiredService<UserKeyRotation>().PrepareAsync(user.User, user.UserKey, RestClient.Password, null, null, Ct);

        var resealed = ZoteroKeys.OpenKey(user.User.Id, prepared.NewUserKey, prepared.ZoteroKey.New);
        Assert.NotNull(resealed);
        Assert.Equal(ZoteroKeys.OpenKey(user.User.Id, user.UserKey, stored), resealed);
    }

    [Fact]
    public void ToString_never_prints_the_key() => Assert.DoesNotContain(ApiKey, new ZoteroConnection(ApiKey, Info).ToString(), StringComparison.Ordinal);

    private static bool Contains(byte[] haystack, byte[] needle) => haystack.AsSpan().IndexOf(needle) >= 0;
}
