// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Api;

/// <summary>The activity chart (activity chart design): writes counted per day and vault, as "you", "others" and "agents".</summary>
[Collection("app")]
public sealed class WriteActivityApiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebApplicationFactory<Program> Api => app.PublicApi;

    private static async Task<string> PutAsync(RestClient user, string path, string content, string? version = null, string? bearer = null)
    {
        using var response = await user.SendAsync(HttpMethod.Put, path, new { content, version }, bearer);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Ct));
        return (await JsonAsync(response))["version"]!.GetValue<string>();
    }

    private static async Task<JsonNode> ActivityAsync(RestClient user, string query = "")
    {
        using var response = await user.GetAsync("/api/write-activity" + query);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    /// <summary>Today's counts of <paramref name="vault"/>: the last day.</summary>
    private static (int You, int Others, int Agents) Today(JsonNode activity, string vault)
    {
        var day = activity["vaults"]!.AsArray().Single(v => v!["name"]!.GetValue<string>() == vault)!["days"]!.AsArray()[^1]!;
        return (day["you"]!.GetValue<int>(), day["others"]!.GetValue<int>(), day["agents"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_note_saved_again_and_again_in_one_changeset_counts_once()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        var v = await PutAsync(alice, alice.Url("plan.md"), "one\n");
        v = await PutAsync(alice, alice.Url("plan.md"), "two\n", v);
        await PutAsync(alice, alice.Url("plan.md"), "three\n", v);
        await PutAsync(alice, alice.Url("other.md"), "x\n");

        var activity = await ActivityAsync(alice);
        Assert.Equal(90, activity["days"]!.GetValue<int>());
        Assert.Equal(90, activity["vaults"]![0]!["days"]!.AsArray().Count);
        Assert.Equal((2, 0, 0), Today(activity, "Arbeit"));
    }

    [Fact]
    public async Task An_agent_counts_as_an_agent_and_obsidian_as_its_person()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        await PutAsync(alice, alice.Url("a.md"), "a\n", bearer: await alice.KeyAsync("laptop", KeyRight.Write));
        await PutAsync(alice, alice.Url("b.md"), "b\n", bearer: await alice.KeyAsync("Obsidian", KeyRight.Write, ApiKeyKind.Device));
        using (var trashed = await alice.SendAsync(HttpMethod.Delete, alice.Url("b.md")))
        {
            Assert.True(trashed.IsSuccessStatusCode);
        }

        Assert.Equal((2, 0, 1), Today(await ActivityAsync(alice), "Arbeit"));
    }

    [Fact]
    public async Task Each_viewer_sees_her_own_writes_as_you()
    {
        var alice = await NewAsync(Api, vault: "Gartenarbeit");
        var bob = await NewAsync(Api, vault: "Work");
        await alice.ShareWithAsync(bob, "garten");
        await PutAsync(alice, alice.Url("a.md"), "a\n");
        await PutAsync(bob, "/api/notes/garten/b.md", "b\n");
        await PutAsync(bob, "/api/notes/garten/c.md", "c\n");

        Assert.Equal((1, 2, 0), Today(await ActivityAsync(alice), "Gartenarbeit"));
        var bobs = await ActivityAsync(bob, "?vault=garten&zone=Europe/Vienna");
        Assert.Equal("garten", Assert.Single(bobs["vaults"]!.AsArray())!["name"]!.GetValue<string>());
        Assert.Equal((2, 1, 0), Today(bobs, "garten"));
    }

    [Fact]
    public async Task The_database_holds_the_counts_sealed_and_padded()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        await PutAsync(alice, alice.Url("Secret plan.md"), "the plan\n");
        await PutAsync(alice, alice.Url("b.md"), "b\n", bearer: await alice.KeyAsync("laptop", KeyRight.Write));
        var vaultId = await alice.VaultIdAsync();

        var doc = await Counts().Find(new BsonDocument("_id", vaultId)).SingleAsync(Ct);
        // The vault id, a revision and the sealed counts: no day, no hour, no person, nothing readable.
        Assert.Equal(["_id", "blob", "rev"], doc.Names.Order(StringComparer.Ordinal));
        Assert.Equal(2, doc["rev"].ToInt64());
        var blob = doc["blob"].AsByteArray;
        Assert.DoesNotContain("Secret", System.Text.Encoding.UTF8.GetString(blob));
        Assert.DoesNotContain("\"o\"", System.Text.Encoding.UTF8.GetString(blob));
        // AES-GCM's nonce and tag around a padded plaintext: the size says nothing finer than the pad's step.
        var sealedOverhead = blob.Length % WriteActivity.PadBytes;
        await PutAsync(alice, alice.Url("c.md"), "c\n");
        var after = (await Counts().Find(new BsonDocument("_id", vaultId)).SingleAsync(Ct))["blob"].AsByteArray;
        Assert.Equal(blob.Length, after.Length);
        Assert.Equal(sealedOverhead, after.Length % WriteActivity.PadBytes);
        Assert.Equal((2, 0, 1), Today(await ActivityAsync(alice), "Arbeit"));
    }

    [Fact]
    public async Task Counts_put_back_from_an_older_revision_do_not_open()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        await PutAsync(alice, alice.Url("a.md"), "a\n");
        var vaultId = await alice.VaultIdAsync();
        var older = await Counts().Find(new BsonDocument("_id", vaultId)).SingleAsync(Ct);
        await PutAsync(alice, alice.Url("b.md"), "b\n");

        // The first revision's blob under the second's number: it was sealed for revision 1, and starts afresh.
        await Counts().UpdateOneAsync(new BsonDocument("_id", vaultId), new BsonDocument("$set", new BsonDocument("blob", older["blob"])), cancellationToken: Ct);
        Assert.Equal((0, 0, 0), Today(await ActivityAsync(alice), "Arbeit"));
        await PutAsync(alice, alice.Url("c.md"), "c\n");
        Assert.Equal((1, 0, 0), Today(await ActivityAsync(alice), "Arbeit"));
    }

    [Fact]
    public async Task The_counts_survive_a_re_keying()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        await PutAsync(alice, alice.Url("a.md"), "a\n");
        await PutAsync(alice, alice.Url("b.md"), "b\n");
        var vaultId = await alice.VaultIdAsync();
        var before = (await Counts().Find(new BsonDocument("_id", vaultId)).SingleAsync(Ct))["blob"].AsByteArray;

        await Api.Services.GetRequiredService<VaultCatalog>().RekeyAsync(vaultId, alice.User.Id, alice.UserKey, Ct);

        Assert.NotEqual(before, (await Counts().Find(new BsonDocument("_id", vaultId)).SingleAsync(Ct))["blob"].AsByteArray);
        Assert.Equal((2, 0, 0), Today(await ActivityAsync(alice), "Arbeit"));
        await PutAsync(alice, alice.Url("c.md"), "c\n");
        Assert.Equal((3, 0, 0), Today(await ActivityAsync(alice), "Arbeit"));
    }

    [Fact]
    public async Task Counts_go_with_their_vault()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        await PutAsync(alice, alice.Url("a.md"), "a\n");
        var vaultId = await alice.VaultIdAsync();
        using (var deleted = await alice.SendAsync(HttpMethod.Post, "/api/vaults/Arbeit/delete", new { password = Password, confirm = "Arbeit" }))
        {
            Assert.True(deleted.IsSuccessStatusCode, await deleted.Content.ReadAsStringAsync(Ct));
        }

        Assert.Equal(0, await Counts().CountDocumentsAsync(new BsonDocument("_id", vaultId), cancellationToken: Ct));
    }

    [Fact]
    public async Task The_counts_kept_in_the_clear_before_go()
    {
        var db = Api.Services.GetRequiredService<IMongoDatabase>();
        var legacy = db.GetCollection<BsonDocument>(WriteActivity.LegacyCollectionName);
        await legacy.InsertOneAsync(new BsonDocument { { "_id", "v/2026-12-05" }, { "vault", "v" }, { "c", new BsonDocument("08", new BsonDocument("o", 3)) } }, cancellationToken: Ct);

        var activity = new WriteActivity(db, 90, NullLogger.Instance);
        var days = await activity.DaysAsync(new UnlockedVault("v", "", new byte[32], DateTime.UtcNow, new VaultLocks()), "o", TimeZoneInfo.Utc, DateTime.UtcNow, Ct);

        Assert.All(days, d => Assert.Equal(0, d.You));
        Assert.DoesNotContain(WriteActivity.LegacyCollectionName, await (await db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct));
    }

    private IMongoCollection<BsonDocument> Counts() =>
        Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<BsonDocument>(WriteActivity.CollectionName);

    [Fact]
    public async Task An_unknown_zone_or_vault_is_refused()
    {
        var alice = await NewAsync(Api, vault: "Arbeit");
        using (var zone = await alice.GetAsync("/api/write-activity?zone=Mars/Olympus"))
        {
            Assert.Equal(HttpStatusCode.BadRequest, zone.StatusCode);
        }

        using var vault = await alice.GetAsync("/api/write-activity?vault=Nope");
        Assert.Equal(HttpStatusCode.NotFound, vault.StatusCode);
    }

    [Fact]
    public void A_members_key_is_a_hash_of_her_writer_id()
    {
        var tag = WriteActivity.PersonTag(false, "w-123")!;
        Assert.NotEqual("w-123", tag);
        Assert.Equal(tag, WriteActivity.PersonTag(false, "w-123"));
        Assert.Equal(WriteActivity.OwnerTag, WriteActivity.PersonTag(true, null));
        Assert.Null(WriteActivity.PersonTag(false, null));
    }
}
