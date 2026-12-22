// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using MongoDB.Driver.Core.Events;

namespace Kumbu.Server.Tests.Drives;

/// <summary>Kept versions and the record of writes (writing to drives design §7, §8, ADR 0211): whole or not there, sealed for
/// the person, counted, kept for the days promised, and gone when they should be.</summary>
[Collection("mongo")]
public sealed class KeptVersionsTests(MongoFixture fixture)
{
    private const string Plan = "/Geheim/Fusionsplan.md", Drive = "drive-1", DriveName = "Geheimlaufwerk";

    private static readonly HiddenDrives None = HiddenDrives.None;

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 10, 26, 9, 0, 0, TimeSpan.Zero));
    private readonly FakeWebDav _server = new();
    private readonly Argon2Kdf _kdf = new(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1));

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static readonly DriveCredentials Chris = new(FakeWebDav.Username, FakeWebDav.Password);

    private WebDavClient Client => new(new Factory(_server), NullLogger<WebDavClient>.Instance);

    private IMongoCollection<BsonDocument> Raw(string name) => _db.GetCollection<BsonDocument>(name);

    private Task<long> CountAsync(string name) => Raw(name).CountDocumentsAsync(new BsonDocument(), cancellationToken: Ct);

    private VaultCatalog Catalog() => new(_db, Options.Create(new KumbuOptions()), _time, NullLogger<VaultCatalog>.Instance);

    private StorageQuota Quota(string? limit = null)
    {
        var catalog = Catalog();
        var options = new KumbuOptions();
        options.Quota.Default = limit ?? "";
        return new StorageQuota(
            _db, catalog, new Admin(_db, catalog, null!, null!, null!, null!, null!, _time, NullLogger<Admin>.Instance), Options.Create(options), _time, NullLogger<StorageQuota>.Instance);
    }

    private KeptVersions Versions(StorageQuota? quota = null) => new(_db, new DriveKeys(_db), quota ?? Quota(), _time);

    private DriveRecord Record() => new(_db, new DriveKeys(_db), _time);

    private async Task<(User User, DriveOwner Owner, string Password)> PersonAsync()
    {
        const string Password = "correct horse battery staple";
        var catalog = Catalog();
        var users = new UserCatalog(
            _db, _kdf, new ApiKeys(_db, catalog, _time, NullLogger<ApiKeys>.Instance), new Connections(_db, catalog, _time, NullLogger<Connections>.Instance), _time,
            NullLogger<UserCatalog>.Instance);
        var name = "u" + Guid.NewGuid().ToString("N")[..12];
        await users.CreateAsync(name, Password, Roles.User, Ct);
        var (user, key, _) = (await users.TrySignInAsync(name, Password, Ct))!.Value;
        return (user, new DriveOwner(user.Id, key), Password);
    }

    private async Task<KeptVersion> KeepAsync(KeptVersions versions, DriveOwner owner, byte[] content, byte[]? basedOn = null, string path = Plan, string drive = Drive)
    {
        _server.Put(path, content);
        var state = await Client.StateAsync(FakeWebDav.Base, Chris, path, Ct);
        await using var file = await Client.GetForKeepingAsync(FakeWebDav.Base, Chris, state!, long.MaxValue, Ct);
        return await versions.KeepAsync(owner, drive, DriveName, file, basedOn, Ct);
    }

    private static async Task<byte[]> ReadAsync(KeptVersions versions, DriveOwner owner, string id)
    {
        var (_, content) = (await versions.OpenAsync(owner, id, None, Ct))!.Value;
        await using var _ = content;
        var all = new MemoryStream();
        await content.CopyToAsync(all, Ct);
        return all.ToArray();
    }

    private static byte[] Bytes(string text) => Encoding.UTF8.GetBytes(text);

    [Theory]
    [InlineData(0), InlineData(7), InlineData(KeptVersions.ChunkBytes), InlineData(2 * KeptVersions.ChunkBytes + 5)]
    public async Task A_version_reads_back_as_it_was(int size)
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var content = RandomNumberGenerator.GetBytes(size);

        var kept = await KeepAsync(versions, owner, content);

        Assert.Equal((Plan, _server.ETagOf(Plan)), (kept.Path, kept.ETag));
        var info = Assert.Single(await versions.ListAsync(owner, Drive, None, Ct));
        Assert.Equal((kept.Id.ToString(), DriveName, Plan, (long)size), (info.Id, info.DriveName, info.Path, info.Size));
        Assert.Equal(_time.GetUtcNow().UtcDateTime.AddDays(30), info.ExpiresAt);
        Assert.Equal(content, await ReadAsync(versions, owner, info.Id));
    }

    [Fact]
    public async Task Nothing_of_a_file_is_stored_in_the_clear()
    {
        var (_, owner, _) = await PersonAsync();
        var kept = await KeepAsync(Versions(), owner, Bytes("# Wir kaufen Acme"));
        var entry = await Record().BeginAsync(owner, Drive, new DriveWriteDetails(DriveName, Plan, DriveAction.Replace, "", "Schreibgehilfe", "Bestätigerin", kept.Id.ToString(), 17), "a1", null, Ct);
        await Record().SettleAsync(entry, DriveOutcome.Done, Ct);

        foreach (var name in await (await _db.ListCollectionNamesAsync(cancellationToken: Ct)).ToListAsync(Ct))
        {
            foreach (var doc in await Raw(name).Find(new BsonDocument()).ToListAsync(Ct))
            {
                foreach (var secret in new[] { "Acme", "Fusionsplan", "Geheim", "Schreibgehilfe", "Bestätigerin" })
                    Assert.True(doc.ToBson().AsSpan().IndexOf(Bytes(secret)) < 0, $"{secret} in {name}");
            }
        }
    }

    [Fact]
    public async Task Another_person_and_a_hidden_drive_get_nothing()
    {
        var (_, owner, _) = await PersonAsync();
        var (_, other, _) = await PersonAsync();
        var versions = Versions();
        var id = (await KeepAsync(versions, owner, Bytes("mine"))).Id.ToString();
        await KeepAsync(versions, other, Bytes("theirs"));
        var hidden = HiddenDrives.Of([Drive]);

        Assert.Null(await versions.OpenAsync(other, id, None, Ct));
        Assert.Null(await versions.OpenAsync(owner, id, hidden, Ct));
        Assert.Null(await versions.OpenAsync(owner, "no id", None, Ct));
        Assert.Empty(await versions.ListAsync(owner, null, hidden, Ct));
        Assert.Empty(await versions.ListAsync(owner, Drive, HiddenDrives.All, Ct));
        _time.Advance(KeptVersions.Busy);
        Assert.False(await versions.DeleteOneAsync(other, id, None, Ct));
        Assert.Equal(0, await versions.DeleteAllAsync(owner, hidden, Ct));
        Assert.Single(await versions.ListAsync(owner, null, None, Ct));
    }

    [Fact]
    public async Task What_a_restore_reads_stays_until_that_restore_is_over()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var id = (await KeepAsync(versions, owner, Bytes("mine"))).Id.ToString();
        _time.Advance(KeptVersions.Busy);

        async Task ReadForAsync(string restore)
        {
            var (_, content) = (await versions.OpenAsync(owner, id, None, Ct, restore))!.Value;
            await using var _ = content;
            await content.CopyToAsync(Stream.Null, Ct);
        }

        // Held only just before the deletion, which had already found it free.
        versions.BeforeDelete = () => ReadForAsync("one");
        Assert.False(await versions.DeleteOneAsync(owner, id, None, Ct));
        versions.BeforeDelete = null;
        Assert.Equal(Bytes("mine"), await ReadAsync(versions, owner, id));

        // Another restore's end doesn't end this one's hold.
        await ReadForAsync("two");
        await ReadForAsync("two");
        await versions.RestoredAsync(id, "two", mayStillLand: false);
        Assert.False(Assert.Single(await versions.ListAsync(owner, null, None, Ct)).Deletable);
        Assert.Equal(0, await versions.DeleteAllAsync(owner, None, Ct));

        // One whose write may still land holds it a while longer, and no more.
        await versions.RestoredAsync(id, "one", mayStillLand: true);
        _time.Advance(KeptVersions.Busy - TimeSpan.FromSeconds(1));
        Assert.False(await versions.DeleteOneAsync(owner, id, None, Ct));
        _time.Advance(TimeSpan.FromSeconds(1));
        Assert.True(await versions.DeleteOneAsync(owner, id, None, Ct));
        Assert.Equal(0, await CountAsync(KeptVersions.ChunksName));
    }

    [Fact]
    public async Task Content_other_than_the_change_was_based_on_is_not_kept()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();

        var refused = await Assert.ThrowsAsync<DriveException>(() => KeepAsync(versions, owner, Bytes("new"), basedOn: SHA256.HashData(Bytes("old"))));

        Assert.Equal(DriveException.Changed, refused.Code);
        Assert.Equal((0, 0), (await CountAsync(KeptVersions.CollectionName), await CountAsync(KeptVersions.ChunksName)));
        await KeepAsync(versions, owner, Bytes("new"), basedOn: SHA256.HashData(Bytes("new")));
    }

    [Fact]
    public async Task A_keep_that_breaks_off_stores_nothing()
    {
        var (_, owner, _) = await PersonAsync();
        var quota = Quota("1GB");
        var versions = Versions(quota);
        _server.CutAfter = KeptVersions.ChunkBytes + 1;

        await Assert.ThrowsAsync<DriveException>(() => KeepAsync(versions, owner, new byte[KeptVersions.ChunkBytes * 2]));

        Assert.Equal(0, quota.ReservedBy(owner.UserId));
        Assert.Equal((0, 0), (await CountAsync(KeptVersions.CollectionName), await CountAsync(KeptVersions.ChunksName)));
    }

    [Fact]
    public async Task A_full_storage_keeps_nothing_even_if_her_usage_was_not_known_yet()
    {
        var (_, owner, _) = await PersonAsync();
        var quota = Quota("1KB");
        var versions = Versions(quota);

        await Assert.ThrowsAsync<QuotaExceededException>(() => KeepAsync(versions, owner, new byte[1025]));
        Assert.Equal(0, await CountAsync(KeptVersions.ChunksName));

        await KeepAsync(versions, owner, new byte[600]);
        await Assert.ThrowsAsync<QuotaExceededException>(() => KeepAsync(versions, owner, new byte[600]));
        Assert.Equal(0, quota.ReservedBy(owner.UserId));
        var figure = await Quota("1KB").FigureAsync(owner.UserId, Ct);
        Assert.Equal((600, 600), (figure.Used, figure.Kept));

        _time.Advance(KeptVersions.Busy);
        Assert.Equal(1, await versions.DeleteAllAsync(owner, None, Ct));
        await quota.SettledAsync();
        await KeepAsync(versions, owner, new byte[600]);
    }

    [Fact]
    public async Task More_days_hold_for_versions_kept_and_fewer_only_for_new_ones()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var kept = _time.GetUtcNow().UtcDateTime;
        await KeepAsync(versions, owner, Bytes("one"));
        _time.Advance(TimeSpan.FromDays(1));

        await versions.SetDaysAsync(owner.UserId, 90, Ct);
        Assert.Equal(kept.AddDays(90), Assert.Single(await versions.ListAsync(owner, null, None, Ct)).ExpiresAt);
        await versions.SetDaysAsync(owner.UserId, 45, Ct);
        await KeepAsync(versions, owner, Bytes("two"));

        Assert.Equal(45, await versions.DaysAsync(owner.UserId, Ct));
        Assert.Equal([kept.AddDays(1 + 45), kept.AddDays(90)], (await versions.ListAsync(owner, null, None, Ct)).Select(v => v.ExpiresAt));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => versions.SetDaysAsync(owner.UserId, 91, Ct));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => versions.SetDaysAsync(owner.UserId, 29, Ct));
    }

    [Fact]
    public async Task Days_raised_while_a_version_is_being_kept_hold_for_it()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        versions.BeforeHead = () => versions.SetDaysAsync(owner.UserId, 60, Ct);

        await KeepAsync(versions, owner, Bytes("one"));

        Assert.Equal(_time.GetUtcNow().UtcDateTime.AddDays(60), Assert.Single(await versions.ListAsync(owner, null, None, Ct)).ExpiresAt);
    }

    /// <summary>Many at once, so a head and a change of the days meet in every order.</summary>
    [Fact]
    public async Task Days_raised_at_the_same_moment_hold_for_every_version()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        await KeepAsync(versions, owner, Bytes("first"));
        var state = await Client.StateAsync(FakeWebDav.Base, Chris, Plan, Ct);

        await Task.WhenAll(Enumerable.Range(0, 8).Select(async i =>
        {
            if (i == 4)
            {
                await versions.SetDaysAsync(owner.UserId, 90, Ct);
                return;
            }

            await using var file = await Client.GetForKeepingAsync(FakeWebDav.Base, Chris, state!, 1024, Ct);
            await versions.KeepAsync(owner, Drive, DriveName, file, null, Ct);
        }));

        var all = await versions.ListAsync(owner, null, None, Ct);
        Assert.Equal(8, all.Count);
        Assert.All(all, v => Assert.Equal(v.At.AddDays(90), v.ExpiresAt));
    }

    [Fact]
    public async Task The_sweep_takes_only_old_chunks_without_a_head()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var kept = await KeepAsync(versions, owner, Bytes("whole"));
        await Raw(KeptVersions.ChunksName).InsertOneAsync(
            new BsonDocument { ["user"] = owner.UserId, ["head"] = ObjectId.GenerateNewId(), ["n"] = 0, ["at"] = _time.GetUtcNow().UtcDateTime, ["blob"] = new BsonBinaryData([1]) }, cancellationToken: Ct);

        _time.Advance(WebDavClient.KeepDeadline);
        Assert.Equal(0, await versions.SweepAsync(Ct));
        _time.Advance(TimeSpan.FromDays(1));
        Assert.Equal(1, await versions.SweepAsync(Ct));

        Assert.Equal(Bytes("whole"), await ReadAsync(versions, owner, kept.Id.ToString()));
    }

    [Fact]
    public async Task An_expired_version_is_gone_and_one_being_read_gets_another_day()
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var id = (await KeepAsync(versions, owner, Bytes("old"))).Id.ToString();

        _time.Advance(TimeSpan.FromDays(30) - TimeSpan.FromMinutes(1));
        await ReadAsync(versions, owner, id);
        Assert.Equal(_time.GetUtcNow().UtcDateTime.AddDays(1), Assert.Single(await versions.ListAsync(owner, null, None, Ct)).ExpiresAt);
        _time.Advance(TimeSpan.FromDays(2));

        Assert.Null(await versions.OpenAsync(owner, id, None, Ct));
    }

    /// <summary>A write "not made so far" may be made late by the server.</summary>
    [Theory]
    [InlineData(DriveOutcome.Unknown), InlineData(DriveOutcome.NotWritten)]
    public async Task A_version_whose_write_may_be_under_way_cannot_be_deleted(string outcome)
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var settled = await KeepAsync(versions, owner, Bytes("settled"));
        await versions.SettledAsync(settled, DriveOutcome.Done, Ct);
        var running = await KeepAsync(versions, owner, Bytes("running"));
        await versions.SettledAsync(running, outcome, Ct);

        Assert.Equal(1, await versions.DeleteAllAsync(owner, None, Ct));
        Assert.Equal((1, 1), (await CountAsync(KeptVersions.CollectionName), await CountAsync(KeptVersions.ChunksName)));
        _time.Advance(KeptVersions.Busy);
        Assert.True(await versions.DeleteOneAsync(owner, running.Id.ToString(), None, Ct));
        Assert.Equal(0, await CountAsync(KeptVersions.ChunksName));
    }

    [Fact]
    public void A_write_ends_before_its_version_can_be_deleted() =>
        Assert.True(KeptVersion.Holds + WebDavClient.KeptWrite + TimeSpan.FromMinutes(1) < KeptVersions.Busy);

    [Theory]
    [InlineData("missing"), InlineData("swapped"), InlineData("changed")]
    public async Task A_damaged_version_never_reads_as_whole(string damage)
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        var id = (await KeepAsync(versions, owner, RandomNumberGenerator.GetBytes(2 * KeptVersions.ChunkBytes))).Id.ToString();
        var chunks = Raw(KeptVersions.ChunksName);
        var two = await chunks.Find(new BsonDocument()).SortBy(d => d["n"]).ToListAsync(Ct);
        if (damage == "missing") await chunks.DeleteOneAsync(new BsonDocument("_id", two[1]["_id"]), Ct);
        if (damage == "swapped") await chunks.UpdateOneAsync(new BsonDocument("_id", two[0]["_id"]), new BsonDocument("$set", new BsonDocument("blob", two[1]["blob"])), cancellationToken: Ct);
        if (damage == "changed")
        {
            var blob = two[1]["blob"].AsByteArray;
            blob[100] ^= 1;
            await chunks.UpdateOneAsync(new BsonDocument("_id", two[1]["_id"]), new BsonDocument("$set", new BsonDocument("blob", blob)), cancellationToken: Ct);
        }

        await Assert.ThrowsAsync<InvalidDataException>(() => ReadAsync(versions, owner, id));
    }

    [Fact]
    public async Task A_new_user_key_opens_what_was_kept_and_seals_the_next_under_a_new_key()
    {
        var (user, owner, password) = await PersonAsync();
        var versions = Versions();
        var old = (await KeepAsync(versions, owner, Bytes("old"))).Id.ToString();
        await Record().BeginAsync(owner, Drive, new DriveWriteDetails(DriveName, Plan, DriveAction.Replace, "", null, null, old, 3), null, null, Ct);

        var rotation = new UserKeyRotation(_db, _kdf, _time, NullLogger<UserKeyRotation>.Instance);
        var after = new DriveOwner(user.Id, (await rotation.RotateAsync(user, owner.UserKey, password, null, Ct))!.NewUserKey);
        var fresh = (await KeepAsync(versions, after, Bytes("new"))).Id.ToString();

        Assert.Equal(Bytes("old"), await ReadAsync(versions, after, old));
        Assert.Equal(Bytes("new"), await ReadAsync(versions, after, fresh));
        Assert.Single(await Record().ListAsync(after, null, None, null, 50, Ct));
        var keys = (await Raw(KeptVersions.CollectionName).Find(new BsonDocument()).ToListAsync(Ct)).Select(d => d["key"].AsString);
        Assert.Equal(2, keys.Distinct().Count());
        await Assert.ThrowsAsync<DriveKeysUnreadableException>(() => versions.ListAsync(owner, null, None, Ct));
        await Assert.ThrowsAsync<DriveKeysUnreadableException>(() => KeepAsync(versions, owner, Bytes("late")));
    }

    [Fact]
    public async Task Keys_that_do_not_open_are_never_replaced()
    {
        var (user, owner, password) = await PersonAsync();
        var versions = Versions();
        await KeepAsync(versions, owner, Bytes("old"));
        var broken = new BsonBinaryData(RandomNumberGenerator.GetBytes(80));
        await Raw("users").UpdateOneAsync(new BsonDocument("_id", user.Id), new BsonDocument("$set", new BsonDocument("driveKeys", broken)), cancellationToken: Ct);

        await Assert.ThrowsAsync<DriveKeysUnreadableException>(() => KeepAsync(versions, owner, Bytes("new")));
        await new UserKeyRotation(_db, _kdf, _time, NullLogger<UserKeyRotation>.Instance).RotateAsync(user, owner.UserKey, password, null, Ct);

        Assert.Equal(broken, (await Raw("users").Find(new BsonDocument("_id", user.Id)).FirstAsync(Ct))["driveKeys"]);
        Assert.Equal(1, await CountAsync(KeptVersions.CollectionName));
    }

    [Fact]
    public async Task Two_first_writes_at_once_share_one_key_list()
    {
        var (_, owner, _) = await PersonAsync();

        var rings = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => new DriveKeys(_db).ForWritingAsync(owner.UserId, owner.UserKey, Ct)));

        Assert.Single(rings.Select(r => r.Current.Id).Distinct());
    }

    [Fact]
    public async Task An_account_gone_meanwhile_keeps_nothing()
    {
        var (user, owner, _) = await PersonAsync();
        var versions = Versions();
        versions.BeforeHead = () => Raw("users").DeleteOneAsync(new BsonDocument("_id", user.Id), Ct);

        await Assert.ThrowsAsync<CredentialsChangedException>(() => KeepAsync(versions, owner, Bytes("late")));

        Assert.Equal((0, 0), (await CountAsync(KeptVersions.CollectionName), await CountAsync(KeptVersions.ChunksName)));
    }

    [Fact]
    public async Task An_entry_is_unknown_until_it_is_settled()
    {
        var (_, owner, _) = await PersonAsync();
        var record = Record();
        var details = new DriveWriteDetails(DriveName, Plan, DriveAction.Delete, DriveOutcome.Done, "Claude", "Chris", "v1", 5);

        var entry = await record.BeginAsync(owner, Drive, details, "attempt-1", null, Ct);
        Assert.Equal(DriveOutcome.Unknown, Assert.Single(await record.ListAsync(owner, null, None, null, 50, Ct)).Details.Outcome);
        Assert.True(await record.BegunAsync("attempt-1", Ct));
        Assert.False(await record.BegunAsync("attempt-2", Ct));
        await record.SettleAsync(entry, DriveOutcome.Done, Ct);
        await record.BeginAsync(owner, "drive-2", details with { Path = "/b.md" }, null, null, Ct);

        var all = await record.ListAsync(owner, null, None, null, 50, Ct);
        var (_, other, _) = await PersonAsync();
        Assert.Empty(await record.ListAsync(other, null, None, null, 50, Ct));
        Assert.Equal(["/b.md", Plan], all.Select(e => e.Details.Path));
        Assert.Equal(details, all[1].Details);
        Assert.Equal([Plan], (await record.ListAsync(owner, null, None, all[0].Id, 50, Ct)).Select(e => e.Details.Path));
        Assert.Equal([Plan], (await record.ListAsync(owner, null, HiddenDrives.Of(["drive-2"]), null, 50, Ct)).Select(e => e.Details.Path));
    }

    [Fact]
    public async Task An_entry_whose_company_refuses_is_not_made()
    {
        var (_, owner, _) = await PersonAsync();

        await Assert.ThrowsAsync<InvalidOperationException>(() => Record().BeginAsync(
            owner, Drive, new DriveWriteDetails(DriveName, Plan, DriveAction.Create, "", null, null, null, 1), "a", (_, _) => throw new InvalidOperationException(), Ct));

        Assert.Equal(0, await CountAsync(DriveRecord.CollectionName));
    }

    /// <summary>Each document belongs to its person, drive, id and time: an operator who swaps or edits them gets nothing shown.</summary>
    [Theory]
    [InlineData("drive"), InlineData("at"), InlineData("blob")]
    public async Task A_version_or_entry_moved_or_edited_does_not_open(string field)
    {
        var (_, owner, _) = await PersonAsync();
        var versions = Versions();
        await KeepAsync(versions, owner, Bytes("one"));
        var details = new DriveWriteDetails(DriveName, Plan, DriveAction.Replace, "", null, null, null, 3);
        await Record().BeginAsync(owner, Drive, details, null, null, Ct);
        _time.Advance(TimeSpan.FromHours(1));
        await KeepAsync(versions, owner, Bytes("two"), drive: "drive-2");
        await Record().BeginAsync(owner, "drive-2", details, null, null, Ct);

        foreach (var name in new[] { KeptVersions.CollectionName, DriveRecord.CollectionName })
        {
            var two = await Raw(name).Find(new BsonDocument()).SortBy(d => d["at"]).ToListAsync(Ct);
            await Raw(name).UpdateOneAsync(new BsonDocument("_id", two[0]["_id"]), new BsonDocument("$set", new BsonDocument(field, two[1][field])), cancellationToken: Ct);
        }

        Assert.Equal("drive-2", Assert.Single(await versions.ListAsync(owner, null, None, Ct)).Drive);
        // An entry says that it can't be read, and nothing else.
        var entries = await Record().ListAsync(owner, null, None, null, 50, Ct);
        Assert.Equal(new DriveWriteDetails("", "", "", DriveOutcome.Unreadable, null, null, null, null), entries[1].Details);
        Assert.Equal(("drive-2", Plan), (entries[0].Drive, entries[0].Details.Path));
        Assert.Equal(1, (await versions.HoldAsync(owner, null, None, Ct)).Unreadable);
    }

    [Fact]
    public async Task A_key_list_made_while_the_user_key_changes_stops_that_change()
    {
        var (user, owner, password) = await PersonAsync();
        var rotation = new UserKeyRotation(_db, _kdf, _time, NullLogger<UserKeyRotation>.Instance);
        var prepared = await rotation.PrepareAsync(user, owner.UserKey, password, null, null, Ct);

        await KeepAsync(Versions(), owner, Bytes("one"));

        await Assert.ThrowsAsync<RotationConflictException>(() => rotation.CommitAsync(prepared, Ct));
    }

    /// <summary>A database put back or a key changed between the key's use and the commit: what was sealed would open for nobody.</summary>
    [Fact]
    public async Task Nothing_is_kept_or_recorded_under_keys_no_longer_in_force()
    {
        var (user, owner, _) = await PersonAsync();
        var versions = Versions();
        await KeepAsync(versions, owner, Bytes("one"));
        var foreign = new BsonDocument("$set", new BsonDocument("driveKeys", new BsonBinaryData([1, 2, 3])));
        var stored = (await Raw("users").Find(new BsonDocument("_id", user.Id)).FirstAsync(Ct))["driveKeys"];
        versions.BeforeHead = () => Raw("users").UpdateOneAsync(new BsonDocument("_id", user.Id), foreign, cancellationToken: Ct);

        await Assert.ThrowsAsync<CredentialsChangedException>(() => KeepAsync(versions, owner, Bytes("two")));
        Assert.Equal(1, await CountAsync(KeptVersions.CollectionName));

        await Raw("users").UpdateOneAsync(new BsonDocument("_id", user.Id), new BsonDocument("$set", new BsonDocument("driveKeys", stored)), cancellationToken: Ct);
        var details = new DriveWriteDetails(DriveName, Plan, DriveAction.Create, "", null, null, null, 1);
        var record = Record();
        record.BeforeEntry = () => Raw("users").DeleteOneAsync(new BsonDocument("_id", user.Id), Ct);
        await Assert.ThrowsAsync<CredentialsChangedException>(() => record.BeginAsync(owner, Drive, details, null, null, Ct));
        Assert.Equal(0, await CountAsync(DriveRecord.CollectionName));
    }

    [Fact]
    public async Task A_user_key_changed_while_a_file_is_kept_stops_the_keep()
    {
        var (user, owner, password) = await PersonAsync();
        var versions = Versions();
        versions.BeforeHead = () => new UserKeyRotation(_db, _kdf, _time, NullLogger<UserKeyRotation>.Instance).RotateAsync(user, owner.UserKey, password, null, Ct);

        await Assert.ThrowsAsync<CredentialsChangedException>(() => KeepAsync(versions, owner, Bytes("late")));

        Assert.Equal(0, await CountAsync(KeptVersions.CollectionName));
    }

    /// <summary>A transaction left open would hold her user document, and with it every session she starts, for a minute.</summary>
    [Fact]
    public async Task A_caller_who_gives_up_leaves_nothing_locked()
    {
        var (user, owner, _) = await PersonAsync();
        using var gone = new CancellationTokenSource();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Record().BeginAsync(
            owner, Drive, new DriveWriteDetails(DriveName, Plan, DriveAction.Create, "", null, null, null, 1), null, async (_, _) => await gone.CancelAsync(), gone.Token));

        await Raw("users").UpdateOneAsync(new BsonDocument("_id", user.Id), new BsonDocument("$set", new BsonDocument("seen", 1)), cancellationToken: Ct).WaitAsync(TimeSpan.FromSeconds(20), Ct);
        Assert.Equal(0, await CountAsync(DriveRecord.CollectionName));
    }

    [Theory]
    [InlineData("limit"), InlineData("count")]
    public async Task Without_her_figures_nothing_is_kept(string failing)
    {
        var (_, owner, _) = await PersonAsync();
        var quota = Quota("1GB");
        var asked = new HashSet<string>();
        quota.Querying = (kind, _) =>
        {
            lock (asked) asked.Add(kind);
            return kind == failing ? Task.FromException(new MongoException("gone")) : Task.CompletedTask;
        };

        var refused = await Assert.ThrowsAnyAsync<Exception>(() => KeepAsync(Versions(quota), owner, Bytes("one")));

        if (failing == "count") Assert.Equal(DriveException.NotKept, Assert.IsType<DriveException>(refused).Code);
        Assert.Contains(failing, asked);
        Assert.Equal((0, 0), (await CountAsync(KeptVersions.CollectionName), await CountAsync(KeptVersions.ChunksName)));
    }

    [Fact]
    public async Task Only_heads_expire_by_themselves()
    {
        await Versions().EnsureReadyAsync(Ct);
        async Task<List<BsonDocument>> ExpiringAsync(string name) =>
            [.. (await (await Raw(name).Indexes.ListAsync(Ct)).ToListAsync(Ct)).Where(i => i.Contains("expireAfterSeconds"))];

        var index = Assert.Single(await ExpiringAsync(KeptVersions.CollectionName));
        Assert.Equal((new BsonDocument("expiresAt", 1), 0), (index["key"].AsBsonDocument, index["expireAfterSeconds"].ToInt32()));
        Assert.Empty(await ExpiringAsync(KeptVersions.ChunksName));
    }

    /// <summary>What was said to be kept or recorded is there after the database's server lost its last second.</summary>
    [Fact]
    public async Task Every_write_waits_for_the_majority()
    {
        var concerns = new List<(string Command, BsonValue Concern)>();
        var settings = MongoClientSettings.FromConnectionString(fixture.ConnectionString);
        settings.ClusterConfigurator = b => b.Subscribe<CommandStartedEvent>(e =>
        {
            // Inside a transaction only its commit has a write concern.
            if (e.CommandName is not ("insert" or "update" or "delete" or "findAndModify" or "commitTransaction") || (e.Command.Contains("autocommit") && e.CommandName != "commitTransaction")) return;
            lock (concerns) concerns.Add((e.CommandName, e.Command.GetValue("writeConcern", new BsonDocument()).AsBsonDocument.GetValue("w", BsonNull.Value)));
        });
        var (_, owner, _) = await PersonAsync();
        var db = new MongoClient(settings).GetDatabase(_db.DatabaseNamespace.DatabaseName);
        var versions = new KeptVersions(db, new DriveKeys(db), Quota(), _time);
        var record = new DriveRecord(db, new DriveKeys(db), _time);

        await KeepAsync(versions, owner, Bytes("one"));
        var entry = await record.BeginAsync(owner, Drive, new DriveWriteDetails(DriveName, Plan, DriveAction.Replace, "", null, null, null, 3), null, null, Ct);
        await record.SettleAsync(entry, DriveOutcome.Done, Ct);

        Assert.Equal(2, concerns.Count(c => c.Command == "commitTransaction"));
        Assert.All(concerns, c => Assert.Equal("majority", c.Concern));
    }
}
