// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Kumbu.Core.Crypto;
using Kumbu.Server.Accounts;
using Kumbu.Server.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Sharing;

/// <summary>
/// HARD RULE 3 (collab design §5.4): after the grant, a member slot is only ever wrapped to the public key pinned in
/// the membership, sealed under the vault key, and never to a key the database names in plain. Everything goes through
/// <see cref="Memberships.WrapToPinAsync"/>, the seam the member's rotation and the re-key finish share.
/// </summary>
[Collection("mongo")]
public sealed class PinTests(MongoFixture fixture)
{
    private const string Password = "correct horse battery staple";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2037, 10, 31, 9, 0, 0, TimeSpan.Zero));
    private readonly CapturedLog _log = new();
    private VaultCatalog? _catalog;

    private VaultCatalog Catalog() =>
        _catalog ??= new(_db, Options.Create(new KumbuOptions()), _time, LoggerFactory.Create(b => b.AddProvider(_log)).CreateLogger<VaultCatalog>());

    private Memberships Memberships() =>
        new(_db, Catalog(), new ServerSecret(_db), Options.Create(new KumbuOptions()), _time, LoggerFactory.Create(b => b.AddProvider(_log)).CreateLogger<Memberships>());

    private UserCatalog Users() =>
        new(_db, new Argon2Kdf(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1)),
            new ApiKeys(_db, Catalog(), _time, NullLogger<ApiKeys>.Instance), new Connections(_db, Catalog(), _time, NullLogger<Connections>.Instance), _time,
            NullLogger<UserCatalog>.Instance);

    private IMongoCollection<SlotDocument> Slots => _db.GetCollection<SlotDocument>("slots");

    private IMongoCollection<MembershipDocument> Docs => _db.GetCollection<MembershipDocument>(Kumbu.Server.Sharing.Memberships.CollectionName);

    private sealed record Person(string Id, byte[] Key);

    private async Task<Person> PersonAsync(string name)
    {
        var (user, _) = await Users().CreateAsync(name, Password, Roles.User, Ct);
        return new(user.Id, (await Users().TrySignInAsync(name, Password, Ct))!.Value.UserKey);
    }

    private async Task<SlotKeyPair> PrivateOfAsync(Person p) =>
        MemberKeys.OpenPrivate(await _db.GetCollection<UserDocument>("users").Find(u => u.Id == p.Id).SingleAsync(Ct), p.Key);

    private async Task<byte[]> PublicOfAsync(Person p)
    {
        using var key = await PrivateOfAsync(p);
        return MemberKeys.PublicFromPrivate(key);
    }

    private Task<MembershipDocument> MembershipAsync(string id) => Docs.Find(m => m.Id == id).SingleAsync(Ct);

    private Task<List<SlotDocument>> MemberSlotsAsync(string membershipId) => Slots.Find(s => s.Kind == SlotDocument.Member && s.Membership == membershipId).ToListAsync(Ct);

    /// <summary><see cref="Memberships.WrapToPinAsync"/> in a transaction of its own, as a rotation or a finish runs it.</summary>
    private async Task<byte[]?> RewrapAsync(string membershipId, byte[] vaultKey, byte[]? newVaultKey)
    {
        var membership = await MembershipAsync(membershipId);
        using var session = await Catalog().StartSessionAsync(Ct);
        return await session.WithTransactionAsync((s, token) => Memberships().WrapToPinAsync(s, membership, vaultKey, newVaultKey, token), cancellationToken: Ct);
    }

    private async Task<(Person Alice, string VaultId, byte[] VaultKey)> AlicesVaultAsync()
    {
        var alice = await PersonAsync("alice");
        var vaultId = await VaultAsync(alice, "Gartenarbeit");
        return (alice, vaultId, await VaultKeyAsync(alice, vaultId));
    }

    private async Task<string> VaultAsync(Person owner, string name) => (await Catalog().CreateForUserAsync(name, owner.Id, owner.Key, Ct)).Id;

    private Task<byte[]> VaultKeyAsync(Person owner, string vaultId) => Catalog().OwnerVaultKeyAsync(owner.Id, owner.Key, vaultId, Ct);

    private Task<string> GrantAsync(Person owner, string vaultId, Person member, string alias) =>
        Memberships().GrantAsync(owner.Id, owner.Key, vaultId, member.Id, member.Key, alias, "Bob", MemberRole.Write, Ct);

    private static void AssertOpensWith(SlotKeyPair key, SlotDocument slot, byte[] expected) =>
        Assert.Equal(expected, MemberSlotCrypto.Unwrap(key, slot.Wrapped, $"slot:{slot.Vault}:member:{slot.Membership}"));

    private bool LoggedDamaged(string membershipId) =>
        _log.Lines.Any(l => l.StartsWith("Warning", StringComparison.Ordinal) && l.Contains(membershipId, StringComparison.Ordinal) && l.Contains("damaged", StringComparison.Ordinal));

    /// <summary>A pin sealed properly under the vault key, for <paramref name="membershipId"/>, holding what the test says.</summary>
    private static byte[] ForgedPin(byte[] vaultKey, string vaultId, string membershipId, MembershipPin content) =>
        VaultCatalog.SealForVault(vaultKey, vaultId, Kumbu.Server.Sharing.Memberships.PinPurpose, JsonSerializer.SerializeToUtf8Bytes(content), $"membership-pin:{vaultId}:{membershipId}");

    private Task SetPinAsync(string membershipId, byte[] pin) =>
        Docs.UpdateOneAsync(m => m.Id == membershipId, Builders<MembershipDocument>.Update.Set(m => m.Pin, pin), cancellationToken: Ct);

    [Fact]
    public async Task A_rewrap_uses_the_pinned_key_not_the_users_document()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        using var bobs = await PrivateOfAsync(bob);
        var bobsPublic = MemberKeys.PublicFromPrivate(bobs);
        Assert.Equal(bobsPublic, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));

        // An attacker with the database puts his key into Bob's user document.
        using var attacker = MemberSlotCrypto.NewKeyPair();
        await _db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == bob.Id, Builders<UserDocument>.Update.Set(u => u.PublicKey, MemberSlotCrypto.PublicOf(attacker)), cancellationToken: Ct);

        var newVaultKey = VaultCrypto.NewKey();
        Assert.Equal(bobsPublic, await RewrapAsync(membershipId, vaultKey, newVaultKey));

        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        AssertOpensWith(bobs, slot, newVaultKey);
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(attacker, slot.Wrapped, $"slot:{vaultId}:member:{membershipId}"));

        // Without a new vault key (a member's rotation), the same vault key, to the same pinned key.
        Assert.Equal(bobsPublic, await RewrapAsync(membershipId, vaultKey, null));
        AssertOpensWith(bobs, Assert.Single(await MemberSlotsAsync(membershipId)), vaultKey);

        // A valid pin never creates a member slot: one that is gone stays gone.
        await Slots.DeleteManyAsync(s => s.Membership == membershipId, Ct);
        Assert.Null(await RewrapAsync(membershipId, vaultKey, newVaultKey));
        Assert.Empty(await MemberSlotsAsync(membershipId));
    }

    [Fact]
    public async Task A_forged_membership_with_a_member_slot_gets_nothing()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var mallory = await PersonAsync("mallory");
        var mallorysPublic = await PublicOfAsync(mallory);

        // Written by someone with the database but without the vault key: a membership for Mallory, its pin sealed
        // under a key of his own, and a member slot naming his key.
        var forged = new MembershipDocument
        {
            Id = "forged-membership",
            Vault = vaultId,
            Owner = alice.Id,
            Member = mallory.Id,
            Role = "write",
            Status = MembershipStatus.Active,
            Pin = Kumbu.Server.Sharing.Memberships.SealPin(VaultCrypto.NewKey(), vaultId, "forged-membership", mallory.Id, mallorysPublic),
            CreatedAt = _time.GetUtcNow().UtcDateTime,
        };
        await Docs.InsertOneAsync(forged, cancellationToken: Ct);
        await Slots.InsertOneAsync(Catalog().MemberSlot(vaultId, forged.Id, mallory.Id, mallory.Key, mallorysPublic, VaultCrypto.NewKey(), "Garten"), cancellationToken: Ct);

        var newVaultKey = VaultCrypto.NewKey();
        Assert.Null(await RewrapAsync(forged.Id, vaultKey, newVaultKey));
        Assert.Null(await RewrapAsync(forged.Id, vaultKey, null));

        // No slot of the forged membership is left, nothing Mallory's key opens to either vault key, and it is logged.
        Assert.Empty(await MemberSlotsAsync(forged.Id));
        using var mallorys = await PrivateOfAsync(mallory);
        foreach (var slot in await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct))
        {
            Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(mallorys, slot.Wrapped, $"slot:{slot.Vault}:member:{slot.Membership}"));
        }

        Assert.True(LoggedDamaged(forged.Id));
        // Nor does a membership without any pin get a slot.
        await SetPinAsync(forged.Id, null!);
        Assert.Null(await RewrapAsync(forged.Id, vaultKey, newVaultKey));
    }

    [Fact]
    public async Task A_pin_for_another_membership_or_vault_is_refused()
    {
        var (alice, gardenId, gardenKey) = await AlicesVaultAsync();
        var workId = await VaultAsync(alice, "Work");
        var workKey = await VaultKeyAsync(alice, workId);
        var bob = await PersonAsync("bob");
        var carol = await PersonAsync("carol");
        var bobsGarden = await GrantAsync(alice, gardenId, bob, "Garten");
        var bobsWork = await GrantAsync(alice, workId, bob, "Arbeit");
        var bobsPublic = await PublicOfAsync(bob);
        var carolsPublic = await PublicOfAsync(carol);
        var bobsPin = (await MembershipAsync(bobsGarden)).Pin!;

        // Copied: Bob's valid pin into Carol's membership of the same vault, and into his own of another vault.
        var carols = await GrantAsync(alice, gardenId, carol, "Garten");
        await SetPinAsync(carols, bobsPin);
        await SetPinAsync(bobsWork, bobsPin);
        Assert.Null(await RewrapAsync(carols, gardenKey, VaultCrypto.NewKey()));
        Assert.Null(await RewrapAsync(bobsWork, workKey, VaultCrypto.NewKey()));
        Assert.Empty(await MemberSlotsAsync(carols));
        Assert.Empty(await MemberSlotsAsync(bobsWork));
        Assert.True(LoggedDamaged(carols));
        Assert.True(LoggedDamaged(bobsWork));

        // Sealed properly for Carol's membership, but naming another membership, or another vault, inside.
        var carols2 = await RegrantAsync(alice, gardenId, carol, carols);
        await SetPinAsync(carols2, ForgedPin(gardenKey, gardenId, carols2, new(bobsGarden, gardenId, carol.Id, MemberSlotCrypto.Hybrid, carolsPublic)));
        Assert.Null(await RewrapAsync(carols2, gardenKey, VaultCrypto.NewKey()));
        Assert.Empty(await MemberSlotsAsync(carols2));

        var carols3 = await RegrantAsync(alice, gardenId, carol, carols2);
        await SetPinAsync(carols3, ForgedPin(gardenKey, gardenId, carols3, new(carols3, workId, carol.Id, MemberSlotCrypto.Hybrid, carolsPublic)));
        Assert.Null(await RewrapAsync(carols3, gardenKey, VaultCrypto.NewKey()));
        Assert.Empty(await MemberSlotsAsync(carols3));

        // An unknown algorithm, a key that isn't of the algorithm named, or a P-256 half off the curve.
        var carols4 = await RegrantAsync(alice, gardenId, carol, carols3);
        await SetPinAsync(carols4, ForgedPin(gardenKey, gardenId, carols4, new(carols4, gardenId, carol.Id, 3, carolsPublic)));
        Assert.Null(await RewrapAsync(carols4, gardenKey, VaultCrypto.NewKey()));
        var carols4b = await RegrantAsync(alice, gardenId, carol, carols4);
        await SetPinAsync(carols4b, ForgedPin(gardenKey, gardenId, carols4b, new(carols4b, gardenId, carol.Id, MemberSlotCrypto.P256, carolsPublic)));
        Assert.Null(await RewrapAsync(carols4b, gardenKey, VaultCrypto.NewKey()));
        var carols5 = await RegrantAsync(alice, gardenId, carol, carols4b);
        var offCurve = (byte[])carolsPublic.Clone();
        offCurve[64] ^= 1;
        await SetPinAsync(carols5, ForgedPin(gardenKey, gardenId, carols5, new(carols5, gardenId, carol.Id, MemberSlotCrypto.Hybrid, offCurve)));
        Assert.Null(await RewrapAsync(carols5, gardenKey, VaultCrypto.NewKey()));

        // Bob's own pin, where it belongs, still works.
        var newKey = VaultCrypto.NewKey();
        Assert.Equal(bobsPublic, await RewrapAsync(bobsGarden, gardenKey, newKey));
        using var bobs = await PrivateOfAsync(bob);
        AssertOpensWith(bobs, Assert.Single(await MemberSlotsAsync(bobsGarden)), newKey);
    }

    [Fact]
    public async Task A_pin_whose_member_field_differs_is_refused()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var carol = await PersonAsync("carol");
        var bobs = await GrantAsync(alice, vaultId, bob, "Garten");
        var carols = await GrantAsync(alice, vaultId, carol, "Garten");
        var bobsPublic = await PublicOfAsync(bob);

        // Carol's membership, its pin sealed properly for it, but naming Bob as the member, with Bob's key.
        await SetPinAsync(carols, ForgedPin(vaultKey, vaultId, carols, new(carols, vaultId, bob.Id, MemberSlotCrypto.Hybrid, bobsPublic)));
        Assert.Null(Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(carols), vaultKey));
        Assert.Null(await RewrapAsync(carols, vaultKey, VaultCrypto.NewKey()));
        Assert.Empty(await MemberSlotsAsync(carols));
        Assert.True(LoggedDamaged(carols));

        // The other way round: Bob's valid pin, with the membership's plain member changed to someone else.
        await Docs.UpdateOneAsync(m => m.Id == bobs, Builders<MembershipDocument>.Update.Set(m => m.Member, "someone-else"), cancellationToken: Ct);
        Assert.Null(await RewrapAsync(bobs, vaultKey, VaultCrypto.NewKey()));
        Assert.Empty(await MemberSlotsAsync(bobs));
    }

    [Fact]
    public async Task A_members_rotation_wraps_only_through_a_valid_pin_to_her_new_key()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var workId = await VaultAsync(alice, "Work");
        var workKey = await VaultKeyAsync(alice, workId);
        var bob = await PersonAsync("bob");
        var garten = await GrantAsync(alice, vaultId, bob, "Garten");
        var work = await GrantAsync(alice, workId, bob, "Arbeit");
        // Someone with the vault key and the database pins his own key into the Work membership, properly sealed.
        using var attacker = MemberSlotCrypto.NewKeyPair();
        await SetPinAsync(work, ForgedPin(workKey, workId, work, new MembershipPin(work, workId, bob.Id, MemberSlotCrypto.P256, MemberSlotCrypto.PublicOf(attacker))));
        using var oldPrivate = await PrivateOfAsync(bob);

        var rotation = new UserKeyRotation(
            _db, new Argon2Kdf(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1)), _time, LoggerFactory.Create(b => b.AddProvider(_log)).CreateLogger<UserKeyRotation>());
        var (user, _, _) = (await Users().TrySignInAsync("bob", Password, Ct))!.Value;
        var newUserKey = (await rotation.RotateAsync(user, bob.Key, Password, null, Ct))!.NewUserKey;

        // The valid pin: the slot is wrapped to the key just made, and the pin names it now; nothing else opens it.
        using var newPrivate = await PrivateOfAsync(bob with { Key = newUserKey });
        var newPublic = MemberKeys.PublicFromPrivate(newPrivate);
        var slot = Assert.Single(await MemberSlotsAsync(garten));
        AssertOpensWith(newPrivate, slot, vaultKey);
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(oldPrivate, slot.Wrapped, $"slot:{vaultId}:member:{garten}"));
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(attacker, slot.Wrapped, $"slot:{vaultId}:member:{garten}"));
        Assert.Equal(newPublic, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(garten), vaultKey));
        Assert.False(LoggedDamaged(garten));

        // The pin naming another key than the one his slot was wrapped to: the slot is gone, the pin left as it was.
        Assert.Empty(await MemberSlotsAsync(work));
        Assert.True(LoggedDamaged(work));
        Assert.Equal(MemberSlotCrypto.PublicOf(attacker), Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(work), workKey));
        Assert.Empty(await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == workId).ToListAsync(Ct));
    }

    /// <summary>The owner's re-keying of the vault, start to finish; the vault's key afterwards.</summary>
    private async Task<byte[]> RekeyAsync(Person owner, string vaultId)
    {
        await Catalog().RekeyAsync(vaultId, owner.Id, owner.Key, Ct);
        return await VaultKeyAsync(owner, vaultId);
    }

    private static byte[] Open(byte[] vaultKey, MembershipDocument doc, string purpose, byte[] sealedBlob, string context) =>
        VaultCatalog.OpenForVault(vaultKey, doc.Vault, purpose, sealedBlob, $"{context}:{doc.Vault}:{doc.Id}");

    [Fact]
    public async Task The_finish_wraps_the_new_key_to_the_pinned_key_not_the_users_document()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        using var bobs = await PrivateOfAsync(bob);
        var bobsPublic = MemberKeys.PublicFromPrivate(bobs);
        // An attacker with the database puts his key into Bob's user document before the owner re-keys.
        using var attacker = MemberSlotCrypto.NewKeyPair();
        await _db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == bob.Id, Builders<UserDocument>.Update.Set(u => u.PublicKey, MemberSlotCrypto.PublicOf(attacker)), cancellationToken: Ct);

        var newKey = await RekeyAsync(alice, vaultId);

        Assert.NotEqual(vaultKey, newKey);
        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        AssertOpensWith(bobs, slot, newKey);
        Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(attacker, slot.Wrapped, $"slot:{vaultId}:member:{membershipId}"));
        // The pin names Bob's key still, under the new key only.
        Assert.Equal(bobsPublic, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), newKey));
        Assert.Null(Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));
        Assert.False(LoggedDamaged(membershipId));
    }

    [Fact]
    public async Task The_finish_creates_no_member_slot_for_a_forged_membership()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var carol = await PersonAsync("carol");
        var dave = await PersonAsync("dave");
        var erin = await PersonAsync("erin");
        var mallory = await PersonAsync("mallory");
        var bobs = await GrantAsync(alice, vaultId, bob, "Garten");
        var bobsPublic = await PublicOfAsync(bob);

        // Written by someone with the database but without the vault key: an active membership for Mallory, its pin
        // sealed under a key of his own, and a member slot naming his key.
        var mallorysPublic = await PublicOfAsync(mallory);
        var forged = new MembershipDocument
        {
            Id = "forged-membership",
            Vault = vaultId,
            Owner = alice.Id,
            Member = mallory.Id,
            Role = "write",
            Status = MembershipStatus.Active,
            Pin = Kumbu.Server.Sharing.Memberships.SealPin(VaultCrypto.NewKey(), vaultId, "forged-membership", mallory.Id, mallorysPublic),
            CreatedAt = _time.GetUtcNow().UtcDateTime,
        };
        await Docs.InsertOneAsync(forged, cancellationToken: Ct);
        await Slots.InsertOneAsync(Catalog().MemberSlot(vaultId, forged.Id, mallory.Id, mallory.Key, mallorysPublic, VaultCrypto.NewKey(), "Garten"), cancellationToken: Ct);
        // Carol's membership is valid, but her member slot is gone: the finish doesn't give her one.
        var carols = await GrantAsync(alice, vaultId, carol, "Garten");
        await Slots.DeleteManyAsync(s => s.Membership == carols, Ct);
        // Pins sealed properly under the vault key, but naming Bob's membership, or Bob as the member with his key.
        var daves = await GrantAsync(alice, vaultId, dave, "Garten");
        await SetPinAsync(daves, ForgedPin(vaultKey, vaultId, daves, new(bobs, vaultId, dave.Id, MemberSlotCrypto.Hybrid, await PublicOfAsync(dave))));
        var erins = await GrantAsync(alice, vaultId, erin, "Garten");
        await SetPinAsync(erins, ForgedPin(vaultKey, vaultId, erins, new(erins, vaultId, bob.Id, MemberSlotCrypto.Hybrid, bobsPublic)));

        var newKey = await RekeyAsync(alice, vaultId);

        // Only Bob's slot is left, wrapped to his key; every other membership's slot is gone, and none was made.
        using var bobsPrivate = await PrivateOfAsync(bob);
        var left = Assert.Single(await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == vaultId).ToListAsync(Ct));
        Assert.Equal(bobs, left.Membership);
        AssertOpensWith(bobsPrivate, left, newKey);
        foreach (var id in new[] { forged.Id, carols, daves, erins }) Assert.Empty(await MemberSlotsAsync(id));
        foreach (var id in new[] { forged.Id, daves, erins }) Assert.True(LoggedDamaged(id), id);
        // Mallory's key opens nothing of the vault, neither key.
        using var mallorys = await PrivateOfAsync(mallory);
        foreach (var slot in await Slots.Find(s => s.Kind == SlotDocument.Member).ToListAsync(Ct))
        {
            Assert.ThrowsAny<CryptographicException>(() => MemberSlotCrypto.Unwrap(mallorys, slot.Wrapped, $"slot:{slot.Vault}:member:{slot.Membership}"));
        }

        // The memberships whose pins didn't hold have none now; Carol's, which did, is sealed again under the new key.
        Assert.Null((await MembershipAsync(forged.Id)).Pin);
        Assert.Null((await MembershipAsync(daves)).Pin);
        Assert.Equal(await PublicOfAsync(carol), Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(carols), newKey));
        // A second run makes nothing either.
        await RekeyAsync(alice, vaultId);
        Assert.Single(await Slots.Find(s => s.Kind == SlotDocument.Member && s.Vault == vaultId).ToListAsync(Ct));
    }

    [Fact]
    public async Task The_finish_reseals_pin_label_writers_and_writerIds_under_the_new_key()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var carol = await PersonAsync("carol");
        var bobs = await GrantAsync(alice, vaultId, bob, "Garten");
        var carols = await Memberships().GrantAsync(alice.Id, alice.Key, vaultId, carol.Id, carol.Key, "Garten", "Carol", MemberRole.Write, Ct);
        await RecordAsync(bobs, vaultId, "key-of-bob", "Claude", vaultKey);
        await RecordAsync(carols, vaultId, "key-of-carol", "Laptop", vaultKey);
        // Carol leaves: her tombstone keeps her label and writers, for the owner's history.
        await Memberships().LeaveAsync(carol.Id, carols, Ct);
        var bobsWriterIds = Kumbu.Server.Sharing.Memberships.OpenWriterIds(await MembershipAsync(bobs), vaultKey);
        var carolsWriterIds = Kumbu.Server.Sharing.Memberships.OpenWriterIds(await MembershipAsync(carols), vaultKey);

        var newKey = await RekeyAsync(alice, vaultId);

        var bobsDoc = await MembershipAsync(bobs);
        Assert.Equal("Bob", System.Text.Encoding.UTF8.GetString(Open(newKey, bobsDoc, Kumbu.Server.Sharing.Memberships.LabelPurpose, bobsDoc.Label, "membership-label")));
        Assert.Equal(new Dictionary<string, string> { ["key-of-bob"] = "Claude" }, Kumbu.Server.Sharing.Memberships.OpenWriters(bobsDoc, newKey));
        // The same writer ids: what the vault's notes carry still resolves.
        Assert.Equal(bobsWriterIds, Kumbu.Server.Sharing.Memberships.OpenWriterIds(bobsDoc, newKey));
        Assert.Equal(await PublicOfAsync(bob), Kumbu.Server.Sharing.Memberships.PinnedKey(bobsDoc, newKey));

        var carolsDoc = await MembershipAsync(carols);
        Assert.Equal(MembershipStatus.Left, carolsDoc.Status);
        Assert.Equal("Carol", System.Text.Encoding.UTF8.GetString(Open(newKey, carolsDoc, Kumbu.Server.Sharing.Memberships.LabelPurpose, carolsDoc.Label, "membership-label")));
        Assert.Equal(new Dictionary<string, string> { ["key-of-carol"] = "Laptop" }, Kumbu.Server.Sharing.Memberships.OpenWriters(carolsDoc, newKey));
        Assert.Equal(carolsWriterIds, Kumbu.Server.Sharing.Memberships.OpenWriterIds(carolsDoc, newKey));
        Assert.Null(carolsDoc.Pin);

        // Under the old key nothing of either opens any more.
        foreach (var doc in new[] { bobsDoc, carolsDoc })
        {
            Assert.ThrowsAny<CryptographicException>(() => Open(vaultKey, doc, Kumbu.Server.Sharing.Memberships.LabelPurpose, doc.Label, "membership-label"));
            Assert.ThrowsAny<CryptographicException>(() => Kumbu.Server.Sharing.Memberships.OpenWriters(doc, vaultKey));
            Assert.ThrowsAny<CryptographicException>(() => Kumbu.Server.Sharing.Memberships.OpenWriterIds(doc, vaultKey));
        }

        Assert.Null(Kumbu.Server.Sharing.Memberships.PinnedKey(bobsDoc, vaultKey));
    }

    /// <summary>A credential of the member recorded in the membership, as creating a key through it does.</summary>
    private async Task RecordAsync(string membershipId, string vaultId, string credentialId, string name, byte[] vaultKey)
    {
        using var session = await Catalog().StartSessionAsync(Ct);
        await session.WithTransactionAsync(
            async (s, token) =>
            {
                await Kumbu.Server.Sharing.Memberships.RecordCredentialAsync(_db, s, membershipId, vaultId, credentialId, name, vaultKey, "An API key", token);
                return true;
            },
            cancellationToken: Ct);
    }

    /// <summary>
    /// Puts a membership back as it was before ADR 0149: the member without an ML-KEM key, her pin naming her P-256 key
    /// alone and her slot wrapped to it. With <paramref name="keepKem"/>, her ML-KEM key stays: she has signed in since,
    /// and her slot is still waiting for its move.
    /// </summary>
    private async Task MakeP256Async(Person member, string vaultId, string membershipId, byte[] vaultKey, bool keepKem = false)
    {
        using var keys = await PrivateOfAsync(member);
        var ecPublic = MemberSlotCrypto.PublicOf(keys.Ec);
        if (!keepKem)
        {
            await _db.GetCollection<UserDocument>("users").UpdateOneAsync(
                u => u.Id == member.Id, Builders<UserDocument>.Update.Unset(u => u.KemPublicKey).Unset(u => u.KemPrivateKey), cancellationToken: Ct);
        }

        await SetPinAsync(membershipId, Kumbu.Server.Sharing.Memberships.SealPin(vaultKey, vaultId, membershipId, member.Id, ecPublic));
        await Slots.UpdateOneAsync(
            s => s.Kind == SlotDocument.Member && s.Membership == membershipId,
            Builders<SlotDocument>.Update.Set(s => s.Wrapped, MemberSlotCrypto.WrapP256Pending(ecPublic, vaultKey, VaultCatalog.MemberSlotContext(vaultId, membershipId))),
            cancellationToken: Ct);
    }

    private async Task<byte> PinAlgAsync(string membershipId, byte[] vaultKey) =>
        Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey)!.Length == MemberSlotCrypto.HybridPublicKeySize ? MemberSlotCrypto.Hybrid : MemberSlotCrypto.P256;

    [Fact]
    public async Task A_grant_wraps_hybrid_and_pins_the_hybrid_key_also_for_an_account_from_before()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        await _db.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == bob.Id, Builders<UserDocument>.Update.Unset(u => u.KemPublicKey).Unset(u => u.KemPrivateKey), cancellationToken: Ct);

        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");

        using var bobs = await PrivateOfAsync(bob);
        Assert.NotNull(bobs.Kem);
        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        Assert.Equal(MemberSlotCrypto.Hybrid, slot.Wrapped[0]);
        AssertOpensWith(bobs, slot, vaultKey);
        Assert.Equal(bobs.PublicKey, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));
    }

    [Fact]
    public async Task A_member_slot_from_before_moves_to_hybrid_at_her_visit()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        await MakeP256Async(bob, vaultId, membershipId, vaultKey);
        var revision = (await MembershipAsync(membershipId)).Revision;
        Assert.Equal(MemberSlotCrypto.P256, Assert.Single(await MemberSlotsAsync(membershipId)).Wrapped[0]);
        Assert.Equal(MemberSlotCrypto.P256, await PinAlgAsync(membershipId, vaultKey));

        Assert.Equal(1, await Memberships().UpgradeSlotsAsync(bob.Id, bob.Key, Ct));

        using var bobs = await PrivateOfAsync(bob);
        Assert.NotNull(bobs.Kem);
        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        Assert.Equal(MemberSlotCrypto.Hybrid, slot.Wrapped[0]);
        AssertOpensWith(bobs, slot, vaultKey);
        Assert.Equal(bobs.PublicKey, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));
        Assert.Equal(revision + 1, (await MembershipAsync(membershipId)).Revision);
        // She still reaches the vault, and so does its owner.
        Assert.Contains(await Catalog().OpenForUserAsync(bob.Id, bob.Key, Ct), a => a.Name == "Garten");
        Assert.Equal(vaultKey, await VaultKeyAsync(alice, vaultId));
        // Nothing left to move.
        Assert.Equal(0, await Memberships().UpgradeSlotsAsync(bob.Id, bob.Key, Ct));
    }

    [Fact]
    public async Task A_rewrap_while_she_is_pending_writes_p256_and_her_next_visit_moves_it()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        await MakeP256Async(bob, vaultId, membershipId, vaultKey, keepKem: true);
        var before = Assert.Single(await MemberSlotsAsync(membershipId)).Wrapped;

        // The pin names her P-256 key alone: the one place that still writes a P-256 slot.
        await RewrapAsync(membershipId, vaultKey, null);
        var rewrapped = Assert.Single(await MemberSlotsAsync(membershipId));
        Assert.Equal(MemberSlotCrypto.P256, rewrapped.Wrapped[0]);
        Assert.NotEqual(before, rewrapped.Wrapped);

        Assert.Equal(1, await Memberships().UpgradeSlotsAsync(bob.Id, bob.Key, Ct));
        Assert.Equal(MemberSlotCrypto.Hybrid, Assert.Single(await MemberSlotsAsync(membershipId)).Wrapped[0]);

        // Once the pin is hybrid, a rewrap is hybrid too.
        await RewrapAsync(membershipId, vaultKey, null);
        Assert.Equal(MemberSlotCrypto.Hybrid, Assert.Single(await MemberSlotsAsync(membershipId)).Wrapped[0]);
    }

    [Fact]
    public async Task A_concurrent_rewrap_during_her_move_wins_and_loses_nothing()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        await MakeP256Async(bob, vaultId, membershipId, vaultKey, keepKem: true);
        var memberships = Memberships();
        var fired = false;
        memberships.BeforeUpgradeWrite = async () =>
        {
            if (fired) return;
            fired = true;
            // A re-key's finish or her rotation, outside the move's transaction.
            await RewrapAsync(membershipId, vaultKey, null);
        };

        Assert.Equal(0, await memberships.UpgradeSlotsAsync(bob.Id, bob.Key, Ct));

        using var bobs = await PrivateOfAsync(bob);
        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        Assert.Equal(MemberSlotCrypto.P256, slot.Wrapped[0]);
        AssertOpensWith(bobs, slot, vaultKey);
        Assert.Equal(MemberSlotCrypto.P256, await PinAlgAsync(membershipId, vaultKey));
        Assert.Equal(1, await Memberships().UpgradeSlotsAsync(bob.Id, bob.Key, Ct));
        AssertOpensWith(bobs, Assert.Single(await MemberSlotsAsync(membershipId)), vaultKey);
    }

    [Fact]
    public async Task A_pin_naming_another_key_is_not_moved()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        await MakeP256Async(bob, vaultId, membershipId, vaultKey, keepKem: true);
        using var attacker = MemberSlotCrypto.NewKeyPair();
        await SetPinAsync(membershipId, ForgedPin(vaultKey, vaultId, membershipId, new MembershipPin(membershipId, vaultId, bob.Id, MemberSlotCrypto.P256, MemberSlotCrypto.PublicOf(attacker))));

        Assert.Equal(0, await Memberships().UpgradeSlotsAsync(bob.Id, bob.Key, Ct));
        Assert.Equal(MemberSlotCrypto.P256, Assert.Single(await MemberSlotsAsync(membershipId)).Wrapped[0]);
        Assert.Equal(MemberSlotCrypto.PublicOf(attacker), Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));
    }

    [Fact]
    public async Task A_pending_members_rotation_moves_her_slot_and_pin_to_her_new_hybrid_key()
    {
        var (alice, vaultId, vaultKey) = await AlicesVaultAsync();
        var bob = await PersonAsync("bob");
        var membershipId = await GrantAsync(alice, vaultId, bob, "Garten");
        await MakeP256Async(bob, vaultId, membershipId, vaultKey, keepKem: true);

        var rotation = new UserKeyRotation(
            _db, new Argon2Kdf(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1)), _time, LoggerFactory.Create(b => b.AddProvider(_log)).CreateLogger<UserKeyRotation>());
        var (user, _, _) = (await Users().TrySignInAsync("bob", Password, Ct))!.Value;
        var newUserKey = (await rotation.RotateAsync(user, bob.Key, Password, null, Ct))!.NewUserKey;

        using var newPrivate = await PrivateOfAsync(bob with { Key = newUserKey });
        var slot = Assert.Single(await MemberSlotsAsync(membershipId));
        Assert.Equal(MemberSlotCrypto.Hybrid, slot.Wrapped[0]);
        AssertOpensWith(newPrivate, slot, vaultKey);
        Assert.Equal(newPrivate.PublicKey, Kumbu.Server.Sharing.Memberships.PinnedKey(await MembershipAsync(membershipId), vaultKey));
        Assert.False(LoggedDamaged(membershipId));
    }

    [Fact]
    public void Nothing_but_WrapToPinAsync_wraps_a_member_slot()
    {
        var root = RepoRoot();
        var wraps = new List<string>();
        var pending = new List<string>();
        var memberSlots = new List<string>();
        foreach (var file in Directory.EnumerateFiles(Path.Combine(root, "src", "Kumbu.Server"), "*.cs", SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}", StringComparison.Ordinal)
                && !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}", StringComparison.Ordinal)))
        {
            var lines = File.ReadAllLines(file);
            for (var i = 0; i < lines.Length; i++)
            {
                if (lines[i].TrimStart().StartsWith("///", StringComparison.Ordinal) || lines[i].TrimStart().StartsWith("//", StringComparison.Ordinal)) continue;
                if (lines[i].Contains("MemberSlotCrypto.WrapHybrid(", StringComparison.Ordinal)) wraps.Add(EnclosingMethod(lines, i));
                if (lines[i].Contains("MemberSlotCrypto.WrapP256Pending", StringComparison.Ordinal)) pending.Add(EnclosingMethod(lines, i));
                if (Regex.IsMatch(lines[i], @"\.MemberSlot\(")) memberSlots.Add(EnclosingMethod(lines, i));
            }
        }

        // The grant's slot (VaultCatalog.MemberSlot, which only a grant and an acceptance call, each with the key derived
        // from the member's private key), the pinned rewrap (WrapTo, for WrapToPinAsync) and the member's own move to
        // hybrid at her visit: nothing else.
        Assert.Equal(["MemberSlot", "UpgradeSlotAsync", "WrapTo"], wraps.Order(StringComparer.Ordinal));
        // P-256 alone (ADR 0149): only to a pin from before the member's first visit after 1.0.0, and only to an app's
        // key recorded before then (FetchKeys.Wrap). Agents like to reuse an old helper; this is where it shows.
        Assert.Equal(["Wrap", "WrapTo"], pending.Order(StringComparer.Ordinal));
        Assert.Equal(["AcceptAsync", "GrantAsync"], memberSlots.Order(StringComparer.Ordinal));
    }

    /// <summary>Grants Carol the vault again after taking her membership <paramref name="old"/> away, as an account
    /// deletion takes it: a fresh membership with a fresh member slot.</summary>
    private async Task<string> RegrantAsync(Person owner, string vaultId, Person member, string old)
    {
        await Docs.DeleteOneAsync(m => m.Id == old, Ct);
        await Slots.DeleteManyAsync(s => s.Membership == old, Ct);
        var id = await GrantAsync(owner, vaultId, member, "Garten");
        Assert.Single(await MemberSlotsAsync(id));
        return id;
    }

    /// <summary>The name of the method or property a source line sits in: the nearest declaration above it at member indentation.</summary>
    private static string EnclosingMethod(string[] lines, int index)
    {
        for (var i = index; i >= 0; i--)
        {
            var m = Regex.Match(lines[i], @"^    (?:(?:public|internal|private|protected|static|async|sealed|override|virtual)\s+)+[\w<>\[\]?,. ()]+?\s+(\w+)\s*[(<]");
            if (m.Success) return m.Groups[1].Value;
        }

        return "?";
    }

    private static string RepoRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Kumbu.slnx"))) return dir.FullName;
        }

        throw new InvalidOperationException("Could not find Kumbu.slnx above " + AppContext.BaseDirectory);
    }
}
