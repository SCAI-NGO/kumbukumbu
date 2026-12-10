// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Server.OAuth;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.OAuth;

/// <summary>The <c>jti</c>s of client assertions (ADR 0158): kept in MongoDB until they expire, so no number of other
/// clients' assertions refuses one, and a restart forgets none.</summary>
[Collection("app")]
public sealed class AssertionJtiTests(KumbuAppFactory app)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private IMongoDatabase Db => app.PublicApi.Services.GetRequiredService<IMongoDatabase>();

    private ClientAssertions Assertions() =>
        new(app.PublicApi.Services.GetRequiredService<IHttpClientFactory>(), TimeProvider.System, Db, NullLogger<ClientAssertions>.Instance);

    private static DateTimeOffset Now => DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds());

    [Fact]
    public async Task A_jti_is_good_once_also_after_a_restart()
    {
        var client = "https://a.example/" + Guid.NewGuid();
        var jti = Guid.NewGuid().ToString();

        Assert.True(await Assertions().RememberAsync(client, jti, Now.AddMinutes(5), Ct));

        Assert.False(await Assertions().RememberAsync(client, jti, Now.AddMinutes(5), Ct));
        Assert.True(await Assertions().RememberAsync("https://b.example/" + Guid.NewGuid(), jti, Now.AddMinutes(5), Ct));
    }

    [Fact]
    public async Task An_expired_jti_counts_as_new_before_the_ttl_monitor_removed_it()
    {
        var client = "https://a.example/" + Guid.NewGuid();
        var jti = Guid.NewGuid().ToString();
        var assertions = Assertions();
        Assert.True(await assertions.RememberAsync(client, jti, Now.AddSeconds(-1), Ct));

        Assert.True(await assertions.RememberAsync(client, jti, Now.AddMinutes(5), Ct));
        Assert.False(await assertions.RememberAsync(client, jti, Now.AddMinutes(5), Ct));
    }

    [Fact]
    public async Task Other_clients_assertions_refuse_none_of_a_third_clients()
    {
        // S10-06: 100,000 live jtis of other clients once filled a server-wide cap and refused every client.
        var marker = Guid.NewGuid().ToString();
        var until = Now.AddMinutes(30).UtcDateTime;
        var collection = Db.GetCollection<BsonDocument>(ClientAssertions.JtiCollection);
        await Assertions().RememberAsync("https://warm.example/" + marker, marker, Now.AddMinutes(1), Ct);
        await collection.InsertManyAsync(
            Enumerable.Range(0, 100_000).Select(i => new BsonDocument { ["_id"] = $"{marker}-{i}", ["expiresAt"] = until }), new InsertManyOptions { IsOrdered = false }, Ct);
        try
        {
            Assert.True(await Assertions().RememberAsync("https://third.example/" + marker, Guid.NewGuid().ToString(), Now.AddMinutes(5), Ct));
        }
        finally
        {
            await collection.DeleteManyAsync(Builders<BsonDocument>.Filter.Regex("_id", new BsonRegularExpression("^" + marker)), Ct);
        }
    }
}
