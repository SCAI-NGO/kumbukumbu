// SPDX-License-Identifier: AGPL-3.0-or-later
using Docker.DotNet.Models;
using MongoDB.Bson;
using MongoDB.Driver;
using Testcontainers.MongoDb;

namespace Kumbu.Server.Tests;

internal static class TestImages
{
    // MongoDB 8 and 9 exit on startup on Linux kernels 6.19–7.0.13 (SERVER-121912 / SERVER-125742),
    // which includes current GitHub runners. 7.0 runs on every kernel and covers what the tests use.
    public const string Mongo = "mongo:7.0";

    /// <summary>
    /// A replica-set MongoDB for tests. Every test gets its own database, and each collection and index is a
    /// WiredTiger file kept open: a full run passes 2000 of them, and at the Docker default soft limit of 2048
    /// open files WiredTiger panics and mongod exits mid-run. 64000 is MongoDB's recommended limit.
    /// </summary>
    /// <remarks>The data lives in memory (tmpfs): the tests wait on MongoDB's journal far more than on the CPU, and
    /// on a CI runner's disk every commit's flush is slow. Nothing of a test's data is meant to outlive the run.
    /// Testcontainers fills <c>HostConfig</c> (ports, labels) before the modifier runs, hence the <c>!</c>.</remarks>
    public static MongoDbContainer MongoContainer() => new MongoDbBuilder(Mongo)
        .WithReplicaSet()
        .WithTmpfsMount("/data/db")
        // WiredTiger's cache takes half the machine's memory by default, beside the data already in memory above: the
        // runner swapped with the apps of a test process on one mongod.
        .WithCommand("--wiredTigerCacheSizeGB", "1")
        .WithCreateParameterModifier(p => p.HostConfig!.Ulimits = [new Ulimit { Name = "nofile", Soft = 64000, Hard = 64000 }])
        .Build();

    private static readonly Lazy<Task<string>> Shared = new(async () =>
    {
        var container = MongoContainer();
        await container.StartAsync();
        return container.GetConnectionString();
    });

    /// <summary>
    /// The one MongoDB container of the test process's apps (<see cref="KumbuAppFactory"/>), each on a database of its
    /// own, started by the first and left running to the end (Testcontainers' reaper removes it). The process's metrics
    /// read every live app's database at each scrape (<c>KumbuMetrics.ReadOnScrape</c>): a container stopped with its
    /// app would have every later scrape wait for its timeout, once for each host that used it.
    /// </summary>
    public static Task<string> SharedMongoAsync() => Shared.Value;

    /// <summary>
    /// A MongoDB the tests share instead of starting a container (<c>KUMBU_TEST_MONGO</c>), for machines where
    /// Docker cannot run it. Databases are per test and random, and dropped after each test (<see cref="TestDatabases"/>): left behind, their files would
    /// pile up on a mongod that outlives the run until it hits its open-file limit.
    /// </summary>
    public static string? ExternalMongo { get; } =
        Environment.GetEnvironmentVariable("KUMBU_TEST_MONGO") is { Length: > 0 } value ? value : null;

    /// <summary>
    /// Initiates the single-node replica set <c>rs0</c> on a fresh <c>mongod --replSet rs0</c> and waits until it
    /// has a primary; an already initiated set is left as it is. The member host is the connection string's own.
    /// </summary>
    public static async Task EnsureReplicaSetAsync(string connectionString, CancellationToken ct)
    {
        var url = MongoUrl.Create(connectionString);
        var admin = new MongoClient(url).GetDatabase("admin");
        var hello = new BsonDocument("hello", 1);

        if (!(await admin.RunCommandAsync<BsonDocument>(hello, cancellationToken: ct)).Contains("setName"))
        {
            var host = url.Server.ToString();
            var config = new BsonDocument
            {
                { "_id", "rs0" },
                { "members", new BsonArray { new BsonDocument { { "_id", 0 }, { "host", host } } } },
            };
            try
            {
                await admin.RunCommandAsync<BsonDocument>(new BsonDocument("replSetInitiate", config), cancellationToken: ct);
            }
            catch (MongoCommandException e) when (e.Code == 23)
            {
                // AlreadyInitialized: another fixture won the race between our hello and here.
            }
        }

        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (!(await admin.RunCommandAsync<BsonDocument>(hello, cancellationToken: ct)).GetValue("isWritablePrimary", false).ToBoolean())
        {
            if (DateTime.UtcNow > deadline)
            {
                throw new TimeoutException($"{url.Server} did not become a writable primary within 30 s.");
            }

            await Task.Delay(250, ct);
        }
    }
}
