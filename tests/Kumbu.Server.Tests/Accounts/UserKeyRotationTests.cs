// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Accounts;

/// <summary>Stage 1 of re-keying (rekeying design §2): a new user key, with every slot and keyed hash that hangs on it.</summary>
[Collection("mongo")]
public sealed class UserKeyRotationTests(MongoFixture fixture)
{
    private const string Password = "correct horse battery staple";
    private const string NewPassword = "tr0ub4dor and three more words";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 10, 26, 9, 0, 0, TimeSpan.Zero));
    private readonly Argon2Kdf _kdf = new(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1));
    private readonly CapturedLog _log = new();
    private VaultCatalog? _catalog;
    private UserKeyRotation? _rotation;

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    private VaultCatalog Catalog() => _catalog ??= new(_db, Options.Create(new KumbuOptions()), _time, NullLogger<VaultCatalog>.Instance);

    private ApiKeys Keys() => new(_db, Catalog(), _time, NullLogger<ApiKeys>.Instance);

    private Connections Connections() => new(_db, Catalog(), _time, NullLogger<Connections>.Instance);

    private UserKeyRotation Rotation() =>
        _rotation ??= new(_db, _kdf, _time, LoggerFactory.Create(b => b.AddProvider(_log)).CreateLogger<UserKeyRotation>());

    private UserCatalog Users() => new(_db, _kdf, Keys(), Connections(), _time, NullLogger<UserCatalog>.Instance, Rotation());

    private Sessions Sessions() => new(_db, _time);

    private IMongoCollection<SlotDocument> Slots => _db.GetCollection<SlotDocument>("slots");

    private IMongoCollection<BsonDocument> UserDocs => _db.GetCollection<BsonDocument>("users");

    private sealed record Account(User User, byte[] Key, string RecoveryKey, DateTime ReadAt, Dictionary<string, string> Vaults);

    /// <summary>A new user, signed in, with a vault of their own for each name.</summary>
    private async Task<Account> AccountAsync(params string[] vaults)
    {
        var users = Users();
        var username = "u" + Guid.NewGuid().ToString("N")[..12];
        var (_, recoveryKey) = await users.CreateAsync(username, Password, Roles.User, Ct);
        var (user, key, readAt) = (await users.TrySignInAsync(username, Password, Ct))!.Value;
        var ids = new Dictionary<string, string>();
        foreach (var name in vaults) ids[name] = (await Catalog().CreateForUserAsync(name, user.Id, key, Ct)).Id;
        return new Account(user, key, recoveryKey, readAt, ids);
    }

    private async Task<HashSet<string>> OpenIdsAsync(Account account, byte[] key) =>
        [.. (await Catalog().OpenForUserAsync(account.User.Id, key, Ct)).Select(v => v.Id)];

    private static Dictionary<string, KeyRight> Grant(string vaultId) => new() { [vaultId] = KeyRight.Write };

    [Fact]
    public async Task After_rotation_password_and_new_recovery_key_open_the_new_user_key()
    {
        var account = await AccountAsync("Arbeit");

        var rotation = await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct);

        Assert.NotNull(rotation);
        var (_, signedIn, _) = (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value;
        Assert.NotEqual(account.Key, signedIn);
        Assert.Equal(rotation.NewUserKey, signedIn);
        var keyId = (await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct))["keyId"].AsByteArray;
        Assert.Equal(rotation.UserKeyId, keyId);

        Assert.Null(await Users().RecoverAsync(account.User.Username, account.RecoveryKey, NewPassword, Ct));
        var recovered = await Users().RecoverWithKeyAsync(account.User.Username, rotation.RecoveryKey, NewPassword, Ct);
        Assert.NotNull(recovered);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, recovered.Value.UserKey));
    }

    [Fact]
    public async Task A_wrong_password_rotates_nothing()
    {
        var account = await AccountAsync("Arbeit");

        Assert.Null(await Rotation().RotateAsync(account.User, account.Key, "not the password at all", null, Ct));
        Assert.Null(await Rotation().RotateAsync(account.User, new byte[32], Password, null, Ct));

        Assert.Equal(account.Key, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);
    }

    [Fact]
    public async Task Vaults_api_keys_and_connections_keep_working()
    {
        var account = await AccountAsync("Arbeit", "Diary");
        var (laptop, laptopInfo) = await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "laptop", Grant(account.Vaults["Arbeit"]), Ct);
        var (_, old) = await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "old", Grant(account.Vaults["Arbeit"]), Ct);
        Assert.True(await Keys().RevokeAsync(account.User, old.Id, Ct));
        await Connections().CreateAsync(account.User, account.Key, account.ReadAt, "claude", Grant(account.Vaults["Diary"]), Ct);

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;
        var key = rotation.NewUserKey;
        _time.Advance(TimeSpan.FromSeconds(1));

        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, key));
        Assert.Equal("Arbeit", (await Catalog().OpenForUserAsync(account.User.Id, key, Ct)).Single(v => v.Id == account.Vaults["Arbeit"]).Name);
        Assert.Equal(account.Vaults["Diary"], await Catalog().FindForUserAsync(account.User.Id, key, "Diary", Ct));

        // The API key's slots never involved the user key.
        Assert.NotNull(await Keys().ResolveAsync(laptop, Ct));
        var opened = Assert.Single(await Catalog().OpenForApiKeyAsync(laptopInfo.Id, laptop, Ct));
        Assert.Equal(account.Vaults["Arbeit"], opened.Vault.Id);

        Assert.Equal(["laptop", "old"], (await Keys().ListAsync(account.User, key, Ct)).Select(k => k.Name));
        Assert.Equal(["claude"], (await Connections().ListAsync(account.User, key, Ct)).Select(c => c.Name));

        // The name hashes are under the new key: taken names stay taken, across keys and connections.
        await Assert.ThrowsAsync<ApiKeyNameTakenException>(() => Keys().CreateAsync(account.User, key, Now, "LAPTOP", Grant(account.Vaults["Arbeit"]), Ct));
        await Assert.ThrowsAsync<ApiKeyNameTakenException>(() => Keys().CreateAsync(account.User, key, Now, "claude", Grant(account.Vaults["Arbeit"]), Ct));
        await Assert.ThrowsAsync<ConnectionNameTakenException>(() => Connections().CreateAsync(account.User, key, Now, "laptop", Grant(account.Vaults["Diary"]), Ct));
        await Assert.ThrowsAsync<VaultNameTakenException>(() => Catalog().CreateForUserAsync("arbeit", account.User.Id, key, Ct, Now));
        // A revoked key's name stays free.
        await Keys().CreateAsync(account.User, key, Now, "old", Grant(account.Vaults["Arbeit"]), Ct);
    }

    [Fact]
    public async Task Only_the_current_session_survives()
    {
        var account = await AccountAsync("Arbeit");
        var kept = await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct);
        var other = await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct);

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, kept, Ct))!;

        var resolved = await Sessions().ResolveAsync(kept, Ct);
        Assert.NotNull(resolved);
        Assert.Equal(rotation.NewUserKey, resolved.Value.UserKey);
        Assert.Null(await Sessions().ResolveAsync(other, Ct));

        // The kept session may still make things: its read time is after the rotation's stamp.
        await Keys().CreateAsync(resolved.Value.User, resolved.Value.UserKey, resolved.Value.CredentialReadAt, "laptop", Grant(account.Vaults["Arbeit"]), Ct);
    }

    [Fact]
    public async Task A_rotation_keeps_a_remembered_session_idle_for_an_hour_and_its_flag()
    {
        var account = await AccountAsync("Arbeit");
        var kept = await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct, remember: true);
        var userSlots = _db.GetCollection<UserSlotDocument>("user_slots");
        var before = await userSlots.Find(s => s.Kind == UserSlotDocument.Session).SingleAsync(Ct);
        _time.Advance(TimeSpan.FromHours(1));

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, kept, Ct))!;

        Assert.NotNull(rotation.KeptSession);
        Assert.Equal(rotation.NewUserKey, (await Sessions().ResolveAsync(kept, Ct))!.Value.UserKey);
        var after = await userSlots.Find(s => s.Kind == UserSlotDocument.Session).SingleAsync(Ct);
        Assert.True(after.Remembered);
        Assert.Equal(before.ExpiresAt, after.ExpiresAt);
        Assert.Equal(before.ConfirmedAt, after.ConfirmedAt);
    }

    [Fact]
    public async Task A_session_refused_since_is_not_brought_back()
    {
        var account = await AccountAsync("Arbeit");
        var secret = await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct);
        var userSlots = _db.GetCollection<UserSlotDocument>("user_slots");
        var leftOver = await userSlots.Find(s => s.Kind == UserSlotDocument.Session).SingleAsync(Ct);
        _time.Advance(TimeSpan.FromMinutes(1));
        Assert.True(await Users().ChangePasswordAsync(account.User, account.Key, Password, NewPassword, revokeApiKeys: false, Ct));
        await userSlots.InsertOneAsync(leftOver, cancellationToken: Ct);

        var rotation = await Rotation().RotateAsync(account.User, account.Key, NewPassword, secret, Ct);

        Assert.NotNull(rotation);
        Assert.Null(rotation.KeptSession);
        Assert.Null(await Sessions().ResolveAsync(secret, Ct));
    }

    [Fact]
    public async Task A_rotation_keeps_a_keys_kind()
    {
        var account = await AccountAsync("Arbeit");
        await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "Arbeit – Obsidian Laptop", Grant(account.Vaults["Arbeit"]), Ct, kind: ApiKeyKind.Device);
        await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "agent", Grant(account.Vaults["Arbeit"]), Ct);

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        var kinds = (await Keys().ListAsync(account.User, rotation.NewUserKey, Ct)).ToDictionary(k => k.Name, k => k.Kind);
        Assert.Equal(ApiKeyKind.Device, kinds["Arbeit – Obsidian Laptop"]);
        Assert.Equal(ApiKeyKind.Agent, kinds["agent"]);
    }

    [Fact]
    public async Task A_rotation_keeps_may_publish()
    {
        var account = await AccountAsync("Arbeit", "Diary");
        var both = new Dictionary<string, KeyRight> { [account.Vaults["Arbeit"]] = KeyRight.Write, [account.Vaults["Diary"]] = KeyRight.Read };
        var (key, info) = await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "agent", both, Ct, publish: new HashSet<string> { account.Vaults["Arbeit"] });
        await Connections().CreateAsync(account.User, account.Key, account.ReadAt, "claude", both, Ct, publish: new HashSet<string> { account.Vaults["Diary"] });

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        Assert.Equal(new[] { account.Vaults["Arbeit"] }, Assert.Single(await Keys().ListAsync(account.User, rotation.NewUserKey, Ct)).Publish);
        Assert.Equal(new[] { account.Vaults["Diary"] }, Assert.Single(await Connections().ListAsync(account.User, rotation.NewUserKey, Ct)).Publish);
        // The key's slots never involved the user key.
        Assert.True((await Catalog().OpenForApiKeyAsync(info.Id, key, Ct)).Single(v => v.Id == account.Vaults["Arbeit"]).MayPublish);
    }

    [Fact]
    public async Task The_old_user_key_opens_nothing()
    {
        var account = await AccountAsync("Arbeit", "Diary");
        await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "laptop", Grant(account.Vaults["Arbeit"]), Ct);
        await Connections().CreateAsync(account.User, account.Key, account.ReadAt, "claude", Grant(account.Vaults["Diary"]), Ct);

        await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct);

        Assert.Empty(await Catalog().OpenForUserAsync(account.User.Id, account.Key, Ct));
        Assert.Null(await Catalog().FindForUserAsync(account.User.Id, account.Key, "Arbeit", Ct));
        Assert.Empty(await Keys().ListAsync(account.User, account.Key, Ct));
        Assert.Empty(await Connections().ListAsync(account.User, account.Key, Ct));
        Assert.Equal(0, await Slots.CountDocumentsAsync(Builders<SlotDocument>.Filter.Eq(s => s.Lookup, VaultCatalog.UserSlotLookup(account.Key, account.User.Id)), cancellationToken: Ct));
    }

    [Theory]
    [InlineData("before-apply", false)]
    [InlineData("inside-apply", false)]
    [InlineData("before-apply", true)]
    [InlineData("inside-apply", true)]
    public async Task A_crash_before_or_inside_apply_leaves_the_old_key_working(string point, bool inRecovery)
    {
        var account = await AccountAsync("Arbeit", "Diary");
        Rotation().FaultAt = at => at == point ? throw new IOException("crash at " + at) : Task.CompletedTask;

        await Assert.ThrowsAsync<IOException>(() => inRecovery
            ? Users().RecoverAsync(account.User.Username, account.RecoveryKey, NewPassword, Ct)
            : Rotation().RotateAsync(account.User, account.Key, Password, null, Ct));

        Rotation().FaultAt = null;
        Assert.Null(await Users().TrySignInAsync(account.User.Username, NewPassword, Ct));
        var (_, key, _) = (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value;
        Assert.Equal(account.Key, key);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, account.Key));
        Assert.False((await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct)).Contains("rekeyPending"));
        // The old recovery key still opens the old user key, so a recovery with it still works.
        var recovered = await Users().RecoverWithKeyAsync(account.User.Username, account.RecoveryKey, NewPassword, Ct);
        Assert.NotNull(recovered);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, recovered.Value.UserKey));
    }

    [Fact]
    public async Task A_concurrent_password_change_makes_apply_fail()
    {
        var account = await AccountAsync("Arbeit");
        var prepared = await Rotation().PrepareAsync(account.User, account.Key, Password, null, null, Ct);

        Assert.True(await Users().ChangePasswordAsync(account.User, account.Key, Password, NewPassword, revokeApiKeys: false, Ct));

        await Assert.ThrowsAsync<RotationConflictException>(() => ApplyAsync(prepared));
        var (_, key, _) = (await Users().TrySignInAsync(account.User.Username, NewPassword, Ct))!.Value;
        Assert.Equal(account.Key, key);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, account.Key));
        var user = await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct);
        Assert.NotEqual(prepared.UserKeyId, user["keyId"].AsByteArray);
        Assert.False(user.Contains("rekeyPending"));
    }

    [Fact]
    public async Task A_key_connection_or_slot_added_between_prepare_and_apply_makes_apply_fail()
    {
        var account = await AccountAsync("Arbeit");

        var prepared = await Rotation().PrepareAsync(account.User, account.Key, Password, null, null, Ct);
        await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "laptop", Grant(account.Vaults["Arbeit"]), Ct);
        await Assert.ThrowsAsync<RotationConflictException>(() => ApplyAsync(prepared));

        prepared = await Rotation().PrepareAsync(account.User, account.Key, Password, null, null, Ct);
        await Connections().CreateAsync(account.User, account.Key, account.ReadAt, "claude", Grant(account.Vaults["Arbeit"]), Ct);
        await Assert.ThrowsAsync<RotationConflictException>(() => ApplyAsync(prepared));

        // A vault creation's slot goes in before its transaction.
        prepared = await Rotation().PrepareAsync(account.User, account.Key, Password, null, null, Ct);
        await Slots.InsertOneAsync(
            new SlotDocument { Vault = "v" + Guid.NewGuid().ToString("N"), Kind = SlotDocument.User, Lookup = prepared.OldLookup, Owner = account.User.Id, Wrapped = [1], CreatedAt = Now },
            cancellationToken: Ct);
        await Assert.ThrowsAsync<RotationConflictException>(() => ApplyAsync(prepared));

        Assert.Equal(account.Key, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);
        Assert.Equal(["laptop"], (await Keys().ListAsync(account.User, account.Key, Ct)).Select(k => k.Name));
        Assert.Equal(["claude"], (await Connections().ListAsync(account.User, account.Key, Ct)).Select(c => c.Name));
    }

    private async Task ApplyAsync(PreparedRotation prepared)
    {
        using var session = await _db.Client.StartSessionAsync(cancellationToken: Ct);
        session.StartTransaction();
        try
        {
            await Rotation().ApplyAsync(session, prepared, Ct);
            await session.CommitTransactionAsync(Ct);
        }
        catch
        {
            await session.AbortTransactionAsync(CancellationToken.None);
            throw;
        }
    }

    [Fact]
    public async Task A_vault_created_during_rotation_is_not_lost()
    {
        var account = await AccountAsync("Arbeit");

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        // A request that read the session before the rotation, creating a vault with the old key after it: 401.
        await Assert.ThrowsAsync<CredentialsChangedException>(() => Catalog().CreateForUserAsync("Neu", account.User.Id, account.Key, Ct, account.ReadAt));
        Assert.Equal(0, await Slots.CountDocumentsAsync(Builders<SlotDocument>.Filter.Eq(s => s.Lookup, VaultCatalog.UserSlotLookup(account.Key, account.User.Id)), cancellationToken: Ct));

        _time.Advance(TimeSpan.FromSeconds(1));
        var created = await Catalog().CreateForUserAsync("Neu", account.User.Id, rotation.NewUserKey, Ct, Now);
        Assert.Contains(created.Id, await OpenIdsAsync(account, rotation.NewUserKey));
    }

    private static async Task WaitForAsync(Func<bool> condition)
    {
        var until = DateTime.UtcNow.AddSeconds(20);
        while (!condition())
        {
            if (DateTime.UtcNow > until) throw new TimeoutException("The condition never held.");
            await Task.Delay(5, Ct);
        }
    }

    [Fact]
    public async Task A_sign_in_during_apply_gets_no_session_with_the_old_key()
    {
        var account = await AccountAsync("Arbeit");
        // Ready before the transaction: building its indexes would wait for it.
        var users = Users();
        Assert.NotNull(await users.TrySignInAsync(account.User.Username, Password, Ct));
        Task<(User User, byte[] UserKey, DateTime CredentialReadAt)?>? signIn = null;
        Rotation().FaultAt = async at =>
        {
            if (at != "inside-apply") return;
            // After the stamp, a sign-in reads the old password slot outside the transaction, and finishes after the commit.
            _time.Advance(TimeSpan.FromSeconds(1));
            var runs = _kdf.Runs;
            signIn = Task.Run(() => users.TrySignInAsync(account.User.Username, Password, Ct), Ct);
            await WaitForAsync(() => _kdf.Runs > runs || signIn.IsCompleted);
        };

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        var (user, key, readAt) = (await signIn!)!.Value;
        Assert.Equal(account.Key, key);
        var changedAt = (await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct))["credentialsChangedAt"].ToUniversalTime();
        Assert.True(readAt > changedAt);
        await Assert.ThrowsAsync<CredentialsChangedException>(() => Sessions().StartAsync(user, key, readAt, Ct));
        Assert.Equal(0, await _db.GetCollection<UserSlotDocument>("user_slots").CountDocumentsAsync(s => s.Kind == UserSlotDocument.Session, cancellationToken: Ct));
        await Assert.ThrowsAsync<CredentialsChangedException>(() => Catalog().CreateForUserAsync("Neu", user.Id, key, Ct, readAt));
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, rotation.NewUserKey));
    }

    /// <summary>A catalog whose Argon2 waits at <paramref name="gate"/>: a password check holds there, after its slot read.</summary>
    private (UserCatalog Users, Argon2Kdf Kdf) GatedUsers(SemaphoreSlim gate)
    {
        var kdf = new Argon2Kdf(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1), gate);
        return (new UserCatalog(_db, kdf, Keys(), Connections(), _time, NullLogger<UserCatalog>.Instance, Rotation()), kdf);
    }

    [Fact]
    public async Task A_password_change_racing_a_rotation_fails_and_changes_nothing()
    {
        var account = await AccountAsync("Arbeit");
        var kept = await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct);
        await Keys().CreateAsync(account.User, account.Key, account.ReadAt, "laptop", Grant(account.Vaults["Arbeit"]), Ct);
        using var gate = new SemaphoreSlim(0, int.MaxValue);
        var (users, kdf) = GatedUsers(gate);

        var change = Task.Run(() => users.ChangePasswordAsync(account.User, account.Key, Password, NewPassword, revokeApiKeys: true, Ct), Ct);
        await WaitForAsync(() => kdf.Runs > 0);
        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, kept, Ct))!;
        gate.Release(100);

        await Assert.ThrowsAsync<PasswordConflictException>(() => change);
        Assert.Null(await Users().TrySignInAsync(account.User.Username, NewPassword, Ct));
        Assert.Equal(rotation.NewUserKey, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);
        // Failed before anything signed the user out or revoked a key.
        Assert.Equal(rotation.NewUserKey, (await Sessions().ResolveAsync(kept, Ct))!.Value.UserKey);
        Assert.Null(Assert.Single(await Keys().ListAsync(account.User, rotation.NewUserKey, Ct)).RevokedAt);
    }

    [Fact]
    public async Task A_new_recovery_key_racing_a_rotation_fails_and_the_rotations_key_works()
    {
        var account = await AccountAsync("Arbeit");
        using var gate = new SemaphoreSlim(0, int.MaxValue);
        var (users, kdf) = GatedUsers(gate);

        var regenerate = Task.Run(() => users.RegenerateRecoveryKeyAsync(account.User.Id, account.Key, Password, Ct), Ct);
        await WaitForAsync(() => kdf.Runs > 0);
        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;
        gate.Release(100);

        await Assert.ThrowsAsync<PasswordConflictException>(() => regenerate);
        Assert.Equal(rotation.NewUserKey, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);
        var recovered = await Users().RecoverWithKeyAsync(account.User.Username, rotation.RecoveryKey, NewPassword, Ct);
        Assert.NotNull(recovered);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, recovered.Value.UserKey));
    }

    [Fact]
    public async Task A_recovery_race_still_lets_one_through()
    {
        for (var round = 0; round < 3; round++)
        {
            var account = await AccountAsync("Arbeit", "Diary");
            var sessions = new List<string>();
            for (var i = 0; i < 4; i++) sessions.Add(await Sessions().StartAsync(account.User, account.Key, account.ReadAt, Ct));
            var first = "first new passphrase " + round;
            var second = "second new passphrase " + round;

            // Requests with the old sessions meanwhile: refused after the stamp, their slots deleted under the recovery's feet.
            var resolving = Task.Run(
                async () =>
                {
                    for (var i = 0; i < 10; i++)
                    {
                        foreach (var secret in sessions) await Sessions().ResolveAsync(secret, Ct);
                    }
                },
                Ct);
            var results = await Task.WhenAll(
                Task.Run(() => Users().RecoverWithKeyAsync(account.User.Username, account.RecoveryKey, first, Ct), Ct),
                Task.Run(() => Users().RecoverWithKeyAsync(account.User.Username, account.RecoveryKey, second, Ct), Ct));
            await resolving;

            var won = Assert.Single(results, r => r is not null)!.Value;
            var winner = results[0] is not null ? first : second;
            var loser = results[0] is not null ? second : first;
            var (_, key, _) = (await Users().TrySignInAsync(account.User.Username, winner, Ct))!.Value;
            Assert.Equal(won.UserKey, key);
            Assert.NotEqual(account.Key, key);
            Assert.Null(await Users().TrySignInAsync(account.User.Username, loser, Ct));
            Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, key));
            Assert.Null(await Users().RecoverAsync(account.User.Username, account.RecoveryKey, Password, Ct));
            Assert.NotNull(await Users().RecoverAsync(account.User.Username, won.RecoveryKey, Password, Ct));
        }
    }

    [Fact]
    public async Task An_old_orphan_slot_is_removed_and_a_young_one_retries()
    {
        var account = await AccountAsync("Arbeit");
        // What a creation leaves between its slot and its vault document (VaultCatalog.CreateForUserAsync).
        var orphanVault = Convert.ToHexStringLower(Guid.NewGuid().ToByteArray());
        var orphan = new SlotDocument
        {
            Vault = orphanVault,
            Kind = SlotDocument.User,
            Lookup = VaultCatalog.UserSlotLookup(account.Key, account.User.Id),
            Owner = account.User.Id,
            NameId = [1, 2, 3],
            Wrapped = VaultCrypto.Seal(
                VaultCrypto.Derive(account.Key, "kumbu/v1/user-slot-kek", System.Text.Encoding.UTF8.GetBytes(orphanVault)), VaultCrypto.NewKey(), $"slot:{orphanVault}:user"),
            CreatedAt = Now,
        };
        await Slots.InsertOneAsync(orphan, cancellationToken: Ct);

        await Assert.ThrowsAsync<RotationConflictException>(() => Rotation().RotateAsync(account.User, account.Key, Password, null, Ct));
        Assert.Equal(3, _log.Lines.Count(l => l.Contains("concurrent change", StringComparison.Ordinal)));
        Assert.Equal(account.Key, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);

        _time.Advance(TimeSpan.FromMinutes(2));
        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        Assert.Null(await Slots.Find(s => s.Id == orphan.Id).FirstOrDefaultAsync(Ct));
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, rotation.NewUserKey));
    }

    [Fact]
    public async Task A_slot_with_a_damaged_meta_is_rewrapped_without_its_name()
    {
        var account = await AccountAsync("Arbeit", "Diary");
        var damaged = account.Vaults["Diary"];
        var vaults = _db.GetCollection<VaultDocument>("vaults");
        var meta = (await vaults.Find(v => v.Id == damaged).FirstAsync(Ct)).Meta;
        meta[^1] ^= 1;
        await vaults.UpdateOneAsync(v => v.Id == damaged, Builders<VaultDocument>.Update.Set(v => v.Meta, meta), cancellationToken: Ct);

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        var slot = await Slots.Find(s => s.Vault == damaged && s.Kind == SlotDocument.User).FirstAsync(Ct);
        Assert.Equal(rotation.NewLookup, slot.Lookup);
        Assert.Null(slot.NameId);
        Assert.Single(await Catalog().UserVaultKeysAsync(account.User.Id, rotation.NewUserKey, [damaged], "A test", Ct));
        Assert.Equal(account.Vaults["Arbeit"], await Catalog().FindForUserAsync(account.User.Id, rotation.NewUserKey, "Arbeit", Ct));
        Assert.Contains(_log.Lines, l => l.StartsWith("Warning", StringComparison.Ordinal) && l.Contains(damaged, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_slot_that_does_not_open_is_left_as_it_is()
    {
        var account = await AccountAsync("Arbeit");
        var stray = new SlotDocument
        {
            Vault = account.Vaults["Arbeit"],
            Kind = SlotDocument.User,
            Lookup = VaultCatalog.UserSlotLookup(account.Key, account.User.Id),
            Owner = account.User.Id,
            Wrapped = [1, 2, 3],
            CreatedAt = Now,
        };
        await Slots.InsertOneAsync(stray, cancellationToken: Ct);

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        var left = await Slots.Find(s => s.Id == stray.Id).FirstAsync(Ct);
        Assert.Equal(stray.Lookup, left.Lookup);
        Assert.Equal(stray.Wrapped, left.Wrapped);
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, rotation.NewUserKey));
    }

    [Fact]
    public async Task A_third_conflict_in_a_recovery_is_retryable_not_wrong_key()
    {
        var account = await AccountAsync("Arbeit");
        Rotation().FaultAt = at => at == "inside-apply" ? throw new RotationConflictException() : Task.CompletedTask;

        await Assert.ThrowsAsync<RecoveryConflictException>(() => Users().RecoverWithKeyAsync(account.User.Username, account.RecoveryKey, NewPassword, Ct));

        Rotation().FaultAt = null;
        Assert.Equal(account.Key, (await Users().TrySignInAsync(account.User.Username, Password, Ct))!.Value.UserKey);
        var recovered = await Users().RecoverWithKeyAsync(account.User.Username, account.RecoveryKey, NewPassword, Ct);
        Assert.NotNull(recovered);
        Assert.Equal(recovered.Value.UserKey, (await Users().TrySignInAsync(account.User.Username, NewPassword, Ct))!.Value.UserKey);
    }

    [Fact]
    public async Task Rotation_records_every_vault_as_pending()
    {
        var account = await AccountAsync("Arbeit", "Diary", "Rezepte");

        var rotation = (await Rotation().RotateAsync(account.User, account.Key, Password, null, Ct))!;

        var pending = (await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct))["rekeyPending"].AsBsonArray.Select(v => v.AsString);
        Assert.Equal(account.Vaults.Values.Order(), pending.Order());

        // A recovery rotates too, and adds nothing twice.
        var recovered = (await Users().RecoverWithKeyAsync(account.User.Username, rotation.RecoveryKey, NewPassword, Ct))!.Value;
        pending = (await UserDocs.Find(new BsonDocument("_id", account.User.Id)).FirstAsync(Ct))["rekeyPending"].AsBsonArray.Select(v => v.AsString);
        Assert.Equal(account.Vaults.Values.Order(), pending.Order());
        Assert.Equal(account.Vaults.Values.ToHashSet(), await OpenIdsAsync(account, recovered.UserKey));
    }

    private Kumbu.Server.Sharing.Memberships Memberships() =>
        new(_db, Catalog(), new ServerSecret(_db), Options.Create(new KumbuOptions()), _time, NullLogger<Kumbu.Server.Sharing.Memberships>.Instance);

    /// <summary>Alice's "Gartenarbeit", shared with Bob (who has his own "Work") under his alias "garten".</summary>
    private async Task<(Account Bob, string VaultId, string MembershipId)> SharedAsync()
    {
        var (_, bob, vaultId, membershipId) = await SharedByAliceAsync();
        return (bob, vaultId, membershipId);
    }

    private async Task<(Account Alice, Account Bob, string VaultId, string MembershipId)> SharedByAliceAsync()
    {
        var alice = await AccountAsync("Gartenarbeit");
        var bob = await AccountAsync("Work");
        var vaultId = alice.Vaults["Gartenarbeit"];
        var membershipId = await Memberships().GrantAsync(
            alice.User.Id, alice.Key, vaultId, bob.User.Id, bob.Key, "garten", "Bob", Kumbu.Server.Sharing.MemberRole.Write, Ct);
        return (alice, bob, vaultId, membershipId);
    }

    private async Task<Dictionary<string, string>> NamesAsync(Account account, byte[] key) =>
        (await Catalog().OpenForUserAsync(account.User.Id, key, Ct)).ToDictionary(v => v.Id, v => v.Name);

    [Fact]
    public async Task A_members_password_change_keeps_the_shared_vault_under_its_alias()
    {
        var (bob, vaultId, _) = await SharedAsync();
        var (key, info) = await Keys().CreateAsync(bob.User, bob.Key, bob.ReadAt, "claude", Grant(vaultId), Ct);

        Assert.True(await Users().ChangePasswordAsync(bob.User, bob.Key, Password, NewPassword, revokeApiKeys: false, Ct));
        // And "Re-encrypt my vaults", which gives him a new user key.
        var rotation = (await Rotation().RotateAsync(bob.User, bob.Key, NewPassword, null, Ct))!;
        _time.Advance(TimeSpan.FromSeconds(1));

        var (_, signedIn, _) = (await Users().TrySignInAsync(bob.User.Username, NewPassword, Ct))!.Value;
        Assert.Equal(rotation.NewUserKey, signedIn);
        Assert.Equal("garten", (await NamesAsync(bob, signedIn))[vaultId]);
        Assert.Equal("Work", (await NamesAsync(bob, signedIn))[bob.Vaults["Work"]]);
        Assert.Empty(await Catalog().OpenForUserAsync(bob.User.Id, bob.Key, Ct));
        // The member slot moved to the new lookup, its alias key with it; his key still reads the alias.
        var slot = await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == vaultId).SingleAsync(Ct);
        Assert.Equal(VaultCatalog.UserSlotLookup(signedIn, bob.User.Id), slot.Lookup);
        Assert.Equal("garten", VaultCatalog.OpenAlias(signedIn, slot));
        Assert.Equal("garten", Assert.Single(await Catalog().OpenForApiKeyAsync(info.Id, key, Ct)).Name);
    }

    [Fact]
    public async Task A_members_recovery_keeps_the_shared_vault()
    {
        var (bob, vaultId, _) = await SharedAsync();

        var recovered = (await Users().RecoverWithKeyAsync(bob.User.Username, bob.RecoveryKey, NewPassword, Ct))!.Value;
        _time.Advance(TimeSpan.FromSeconds(1));

        Assert.NotEqual(bob.Key, recovered.UserKey);
        var names = await NamesAsync(bob, recovered.UserKey);
        Assert.Equal("garten", names[vaultId]);
        Assert.Equal(2, names.Count);
        // The shared vault is the owner's to re-key, not his.
        var pending = (await UserDocs.Find(new BsonDocument("_id", bob.User.Id)).FirstAsync(Ct))["rekeyPending"].AsBsonArray.Select(v => v.AsString);
        Assert.Equal([bob.Vaults["Work"]], pending);
    }

    [Fact]
    public async Task After_a_members_rotation_the_alias_still_blocks_an_own_vault_of_that_name()
    {
        var (bob, vaultId, membershipId) = await SharedAsync();

        var key = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!.NewUserKey;
        _time.Advance(TimeSpan.FromSeconds(1));

        await Assert.ThrowsAsync<VaultNameTakenException>(() => Catalog().CreateForUserAsync("GARTEN", bob.User.Id, key, Ct, Now));
        await Assert.ThrowsAsync<VaultNameTakenException>(() => Catalog().RenameAliasAsync(bob.User.Id, key, membershipId, "work", Ct));
        // Renamed under the new key, the old name is free and the new one taken.
        await Catalog().RenameAliasAsync(bob.User.Id, key, membershipId, "Beet", Ct);
        Assert.Equal("Beet", (await NamesAsync(bob, key))[vaultId]);
        await Assert.ThrowsAsync<VaultNameTakenException>(() => Catalog().CreateForUserAsync("beet", bob.User.Id, key, Ct, Now));
        await Catalog().CreateForUserAsync("garten", bob.User.Id, key, Ct, Now);
    }

    [Fact]
    public async Task A_rename_between_prepare_and_apply_makes_apply_fail()
    {
        var (bob, _, membershipId) = await SharedAsync();
        var prepared = await Rotation().PrepareAsync(bob.User, bob.Key, Password, null, null, Ct);

        await Catalog().RenameAliasAsync(bob.User.Id, bob.Key, membershipId, "Beet", Ct);

        await Assert.ThrowsAsync<RotationConflictException>(() => Rotation().CommitAsync(prepared, Ct));
    }

    /// <summary>Bob's own vault, renamed from <c>Gartenarbeit</c> to <c>Garten</c> through the catalog.</summary>
    private async Task<(Account Bob, string VaultId)> RenamedAsync()
    {
        var bob = await AccountAsync("Gartenarbeit");
        var vaultId = bob.Vaults["Gartenarbeit"];
        var vault = (await Catalog().OpenForUserAsync(bob.User.Id, bob.Key, Ct)).Single(v => v.Id == vaultId).Vault;
        await Catalog().RenameVaultAsync(bob.User.Id, bob.Key, vault, "Garten", Ct);
        return (bob, vaultId);
    }

    /// <summary>The name index under <paramref name="key"/> holds the vault under <c>Garten</c>, and the old name is free.</summary>
    private async Task AssertIndexedAsGartenAsync(Account bob, string vaultId, byte[] key)
    {
        Assert.Equal(vaultId, await Catalog().FindForUserAsync(bob.User.Id, key, "Garten", Ct));
        Assert.Equal("Garten", (await NamesAsync(bob, key))[vaultId]);
        await Assert.ThrowsAsync<VaultNameTakenException>(() => Catalog().CreateForUserAsync("garten", bob.User.Id, key, Ct, Now));
        await Catalog().CreateForUserAsync("Gartenarbeit", bob.User.Id, key, Ct, Now);
    }

    [Fact]
    public async Task A_rotation_keeps_a_renamed_vaults_name_in_the_index()
    {
        var (bob, vaultId) = await RenamedAsync();

        var key = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!.NewUserKey;
        _time.Advance(TimeSpan.FromSeconds(1));

        await AssertIndexedAsGartenAsync(bob, vaultId, key);
    }

    [Fact]
    public async Task A_vault_rename_between_prepare_and_apply_makes_apply_fail()
    {
        var bob = await AccountAsync("Gartenarbeit");
        var vaultId = bob.Vaults["Gartenarbeit"];
        var prepared = await Rotation().PrepareAsync(bob.User, bob.Key, Password, null, null, Ct);

        var vault = (await Catalog().OpenForUserAsync(bob.User.Id, bob.Key, Ct)).Single(v => v.Id == vaultId).Vault;
        await Catalog().RenameVaultAsync(bob.User.Id, bob.Key, vault, "Garten", Ct);

        await Assert.ThrowsAsync<RotationConflictException>(() => Rotation().CommitAsync(prepared, Ct));
        // The rename stands, under the old key.
        Assert.Equal(vaultId, await Catalog().FindForUserAsync(bob.User.Id, bob.Key, "Garten", Ct));
        Assert.Null(await Catalog().FindForUserAsync(bob.User.Id, bob.Key, "Gartenarbeit", Ct));

        var key = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!.NewUserKey;
        _time.Advance(TimeSpan.FromSeconds(1));
        await AssertIndexedAsGartenAsync(bob, vaultId, key);
    }

    [Fact]
    public async Task A_vault_rename_between_prepare_and_apply_conflicts_on_a_slot_without_a_name_hash()
    {
        var bob = await AccountAsync("Gartenarbeit");
        var vaultId = bob.Vaults["Gartenarbeit"];
        // As a rotation leaves a slot whose meta didn't open: without its name hash.
        await Slots.UpdateOneAsync(s => s.Vault == vaultId && s.Kind == SlotDocument.User, Builders<SlotDocument>.Update.Unset(s => s.NameId), cancellationToken: Ct);
        var prepared = await Rotation().PrepareAsync(bob.User, bob.Key, Password, null, null, Ct);

        var vault = (await Catalog().OpenForUserAsync(bob.User.Id, bob.Key, Ct)).Single(v => v.Id == vaultId).Vault;
        await Catalog().RenameVaultAsync(bob.User.Id, bob.Key, vault, "Garten", Ct);

        await Assert.ThrowsAsync<RotationConflictException>(() => Rotation().CommitAsync(prepared, Ct));
        Assert.Equal(vaultId, await Catalog().FindForUserAsync(bob.User.Id, bob.Key, "Garten", Ct));
    }

    [Fact]
    public async Task A_rotation_reseals_a_rekey_notice()
    {
        var (alice, bob, vaultId, _) = await SharedByAliceAsync();
        await Keys().CreateAsync(bob.User, bob.Key, bob.ReadAt, "claude", Grant(vaultId), Ct);
        await Catalog().RekeyAsync(vaultId, alice.User.Id, alice.Key, Ct);

        var key = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!.NewUserKey;
        _time.Advance(TimeSpan.FromSeconds(1));

        var (notice, alias) = Assert.Single(await Kumbu.Server.Sharing.MemberNotices.ListAsync(_db, bob.User.Id, key, Now, new HashSet<string>(), Ct));
        Assert.Equal(("vault-rekeyed", "garten"), (notice.Kind, alias));
    }

    [Fact]
    public async Task A_member_slot_whose_alias_does_not_open_is_left_as_it_is()
    {
        var (bob, vaultId, _) = await SharedAsync();
        var before = await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == vaultId).SingleAsync(Ct);
        // Flipped, not zeroed: a last byte that was already 0 would leave the alias opening, once in 256 runs.
        await Slots.UpdateOneAsync(s => s.Id == before.Id, Builders<SlotDocument>.Update.Set(s => s.Alias, (byte[])[.. before.Alias!.Take(before.Alias!.Length - 1), (byte)(before.Alias![^1] ^ 0xFF)]), cancellationToken: Ct);

        Assert.NotNull(await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct));

        // Still in the name index under its old lookup, rather than rewrapped without its hash.
        var after = await Slots.Find(s => s.Id == before.Id).SingleAsync(Ct);
        Assert.Equal(before.Lookup, after.Lookup);
        Assert.Equal(before.NameId, after.NameId);
        Assert.Equal(before.AliasKey, after.AliasKey);
    }

    private Task<UserDocument> UserDocAsync(Account account) => _db.GetCollection<UserDocument>("users").Find(u => u.Id == account.User.Id).SingleAsync(Ct);

    private Task<Kumbu.Server.Sharing.MembershipDocument> MembershipAsync(string id) =>
        _db.GetCollection<Kumbu.Server.Sharing.MembershipDocument>(Kumbu.Server.Sharing.Memberships.CollectionName).Find(m => m.Id == id).SingleAsync(Ct);

    /// <summary>
    /// After a rotation of Bob's user key to <paramref name="newKey"/>: he has a keypair other than <paramref name="oldPublic"/>,
    /// whose private key opens with the new key; the membership's pin names its public key, with <c>revision</c> at
    /// <paramref name="revision"/>; his member slot opens with it to the vault's key, and the vault opens under his alias in
    /// a new process.
    /// </summary>
    private async Task AssertRotatedKeypairAsync(Account alice, Account bob, byte[] newKey, byte[] oldPublic, string vaultId, string membershipId, int revision)
    {
        var doc = await UserDocAsync(bob);
        Assert.NotEqual(oldPublic, doc.PublicKey);
        using var privateKey = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(doc, newKey);
        var newPublic = Kumbu.Server.Sharing.MemberKeys.PublicFromPrivate(privateKey);
        // The pin names his hybrid key, P-256 and ML-KEM-768 (ADR 0149).
        byte[] hybridPublic = [.. doc.PublicKey!, .. doc.KemPublicKey!];
        Assert.Equal(newPublic, hybridPublic);

        var vaultKey = await Catalog().OwnerVaultKeyAsync(alice.User.Id, alice.Key, vaultId, Ct);
        var membership = await MembershipAsync(membershipId);
        Assert.Equal(revision, membership.Revision);
        Assert.Equal(newPublic, Kumbu.Server.Sharing.Memberships.PinnedKey(membership, vaultKey));
        var slot = await Slots.Find(s => s.Kind == SlotDocument.Member && s.Membership == membershipId).SingleAsync(Ct);
        Assert.Equal(vaultKey, VaultCatalog.OpenMemberSlot(privateKey, slot));

        var fresh = new VaultCatalog(_db, Options.Create(new KumbuOptions()), _time, NullLogger<VaultCatalog>.Instance);
        Assert.Equal("garten", (await fresh.OpenForUserAsync(bob.User.Id, newKey, Ct)).Single(v => v.Id == vaultId).Name);
    }

    [Fact]
    public async Task A_password_change_makes_a_new_keypair_and_the_shared_vault_still_opens()
    {
        var (alice, bob, vaultId, membershipId) = await SharedByAliceAsync();
        var oldPublic = (await UserDocAsync(bob)).PublicKey!;
        var revision = (await MembershipAsync(membershipId)).Revision;

        // A password change with "re-encrypt": the new password, then a new user key under it.
        Assert.True(await Users().ChangePasswordAsync(bob.User, bob.Key, Password, NewPassword, revokeApiKeys: false, Ct));
        var rotation = (await Rotation().RotateAsync(bob.User, bob.Key, NewPassword, null, Ct))!;
        _time.Advance(TimeSpan.FromSeconds(1));

        await AssertRotatedKeypairAsync(alice, bob, rotation.NewUserKey, oldPublic, vaultId, membershipId, revision + 1);
        // Alice still opens her vault, and nothing of it changed for her.
        Assert.Contains(vaultId, await OpenIdsAsync(alice, alice.Key));
    }

    [Fact]
    public async Task After_a_rotation_the_old_private_key_opens_no_member_slot()
    {
        var (alice, bob, vaultId, _) = await SharedByAliceAsync();
        var carol = await AccountAsync("Arbeit");
        await Memberships().GrantAsync(carol.User.Id, carol.Key, carol.Vaults["Arbeit"], bob.User.Id, bob.Key, "arbeit", "Bob", Kumbu.Server.Sharing.MemberRole.Read, Ct);
        // What a leak gives: his old private key, from an old backup and an old password.
        using var oldPrivate = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(await UserDocAsync(bob), bob.Key);
        var before = await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct);
        Assert.Equal(2, before.Count);
        Assert.All(before, s => VaultCatalog.OpenMemberSlot(oldPrivate, s));

        var rotation = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!;

        var after = await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct);
        Assert.Equal(before.Select(s => s.Id).Order(), after.Select(s => s.Id).Order());
        Assert.All(after, s => Assert.ThrowsAny<CryptographicException>(() => VaultCatalog.OpenMemberSlot(oldPrivate, s)));
        // And the new one opens both.
        using var newPrivate = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(await UserDocAsync(bob), rotation.NewUserKey);
        Assert.All(after, s => VaultCatalog.OpenMemberSlot(newPrivate, s));
        Assert.Equal(["Work", "arbeit", "garten"], (await NamesAsync(bob, rotation.NewUserKey)).Values.Order(StringComparer.Ordinal));
        Assert.Contains(vaultId, await OpenIdsAsync(alice, alice.Key));
    }

    [Fact]
    public async Task Recovery_and_re_encrypt_my_vaults_rotate_the_keypair_too()
    {
        var (alice, bob, vaultId, membershipId) = await SharedByAliceAsync();
        var first = (await UserDocAsync(bob)).PublicKey!;
        var revision = (await MembershipAsync(membershipId)).Revision;

        var recovered = (await Users().RecoverWithKeyAsync(bob.User.Username, bob.RecoveryKey, NewPassword, Ct))!.Value;
        _time.Advance(TimeSpan.FromSeconds(1));
        await AssertRotatedKeypairAsync(alice, bob, recovered.UserKey, first, vaultId, membershipId, revision + 1);

        var second = (await UserDocAsync(bob)).PublicKey!;
        var rotation = (await Rotation().RotateAsync(bob.User, recovered.UserKey, NewPassword, null, Ct))!;
        _time.Advance(TimeSpan.FromSeconds(1));
        await AssertRotatedKeypairAsync(alice, bob, rotation.NewUserKey, second, vaultId, membershipId, revision + 2);
        Assert.NotEqual(first, (await UserDocAsync(bob)).PublicKey);
    }

    [Fact]
    public async Task A_rotation_racing_a_role_change_conflicts()
    {
        var (alice, bob, vaultId, membershipId) = await SharedByAliceAsync();
        var oldPublic = (await UserDocAsync(bob)).PublicKey!;

        // Prepared, then the owner lowers his role: the pin the rotation would write is from before it.
        var prepared = await Rotation().PrepareAsync(bob.User, bob.Key, Password, null, null, Ct);
        await Kumbu.Server.Tests.Sharing.Share.SetRoleAsync(_db, membershipId, Kumbu.Server.Sharing.MemberRole.Read);
        await Assert.ThrowsAsync<RotationConflictException>(() => Rotation().CommitAsync(prepared, Ct));
        Assert.Equal(oldPublic, (await UserDocAsync(bob)).PublicKey);
        Assert.Equal(1, (await MembershipAsync(membershipId)).Revision);
        Assert.Equal(["Work", "garten"], (await NamesAsync(bob, bob.Key)).Values.Order(StringComparer.Ordinal));

        // Through RotateAsync the conflict is prepared again, and the second attempt gets through.
        var raced = false;
        Rotation().FaultAt = async at =>
        {
            if (at != "before-apply" || raced) return;
            raced = true;
            await Kumbu.Server.Tests.Sharing.Share.SetRoleAsync(_db, membershipId, Kumbu.Server.Sharing.MemberRole.Maintain);
        };
        var rotation = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!;
        Rotation().FaultAt = null;
        _time.Advance(TimeSpan.FromSeconds(1));

        Assert.Single(_log.Lines, l => l.Contains("met a concurrent change", StringComparison.Ordinal));
        Assert.Equal("maintain", (await MembershipAsync(membershipId)).Role);
        await AssertRotatedKeypairAsync(alice, bob, rotation.NewUserKey, oldPublic, vaultId, membershipId, 3);
    }

    [Fact]
    public async Task A_member_slot_without_a_membership_is_deleted_as_damaged()
    {
        var (_, bob, vaultId, membershipId) = await SharedByAliceAsync();
        using var oldPrivate = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(await UserDocAsync(bob), bob.Key);
        // Its membership gone behind the server's back: a slot without a pin, which the old private key still opens.
        await _db.GetCollection<Kumbu.Server.Sharing.MembershipDocument>(Kumbu.Server.Sharing.Memberships.CollectionName).DeleteOneAsync(m => m.Id == membershipId, Ct);
        var orphan = await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == vaultId).SingleAsync(Ct);
        VaultCatalog.OpenMemberSlot(oldPrivate, orphan);

        var rotation = (await Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct))!;

        // No member slot is left that the old private key opens: this one is gone.
        Assert.Empty(await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct));
        Assert.Single(_log.Lines, l => l.Contains("has no membership: damaged", StringComparison.Ordinal));
        Assert.Equal(["Work"], (await NamesAsync(bob, rotation.NewUserKey)).Values);
    }

    [Fact]
    public async Task A_grant_racing_the_members_rotation_never_commits_a_slot_under_the_old_key()
    {
        var alice = await AccountAsync("Gartenarbeit");
        var bob = await AccountAsync("Work");
        using var oldPrivate = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(await UserDocAsync(bob), bob.Key);
        var memberships = Memberships();
        Task<PreparedRotation?>? rotating = null;
        memberships.FaultAt = async at =>
        {
            if (at != "inside-grant" || rotating is not null) return;
            // His rotation runs while the grant's writes wait uncommitted: it must not commit past them unseen.
            rotating = Task.Run(() => Rotation().RotateAsync(bob.User, bob.Key, Password, null, Ct));
            await Task.WhenAny(rotating, Task.Delay(TimeSpan.FromSeconds(2), Ct));
        };

        string? membershipId = null;
        try
        {
            membershipId = await memberships.GrantAsync(
                alice.User.Id, alice.Key, alice.Vaults["Gartenarbeit"], bob.User.Id, bob.Key, "garten", "Bob", Kumbu.Server.Sharing.MemberRole.Write, Ct);
        }
        catch (CredentialsChangedException)
        {
            // The rotation came first: the grant is refused, which is fine too.
        }

        var rotation = (await rotating!)!;
        var slots = await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct);
        Assert.All(slots, s => Assert.ThrowsAny<CryptographicException>(() => VaultCatalog.OpenMemberSlot(oldPrivate, s)));
        Assert.All(slots, s => Assert.Equal(VaultCatalog.UserSlotLookup(rotation.NewUserKey, bob.User.Id), s.Lookup));
        if (membershipId is not null)
        {
            using var newPrivate = Kumbu.Server.Sharing.MemberKeys.OpenPrivate(await UserDocAsync(bob), rotation.NewUserKey);
            VaultCatalog.OpenMemberSlot(newPrivate, Assert.Single(slots));
            Assert.Equal("garten", (await NamesAsync(bob, rotation.NewUserKey))[alice.Vaults["Gartenarbeit"]]);
        }
    }
}

