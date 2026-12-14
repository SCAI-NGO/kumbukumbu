// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Text;
using Kumbu.Core.Crypto;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Vaults.VaultWorld;

namespace Kumbu.Server.Tests.Drives;

/// <summary>What Kumbu² keeps of a drive (the WebDAV drives design §4.1, §4.4): its settings, listing and link targets,
/// sealed under the vault key, re-keyed and deleted with the vault, counted towards its owner's storage.</summary>
[Collection("mongo")]
public sealed class DriveStoreTests(MongoFixture fixture)
{
    private const string Password = "correct horse battery staple";

    private const string DavUser = "lea-at-the-dav-server";

    private const string DavPassword = "dav-password-0123456789";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly IMongoDatabase _db = fixture.NewDatabase();
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
    private readonly Argon2Kdf _kdf = new(new Argon2Parameters(MemoryKiB: 1024, Iterations: 1, Parallelism: 1));
    private VaultCatalog? _catalog;

    private VaultCatalog Catalog() => _catalog ??= NewCatalog();

    /// <summary>Another server process on the same database: it reads the vault from MongoDB.</summary>
    private VaultCatalog NewCatalog() => new(_db, Options.Create(new KumbuOptions()), _time, NullLogger<VaultCatalog>.Instance);

    private UserCatalog Users()
    {
        var keys = new ApiKeys(_db, Catalog(), _time, NullLogger<ApiKeys>.Instance);
        var connections = new Connections(_db, Catalog(), _time, NullLogger<Connections>.Instance);
        return new UserCatalog(_db, _kdf, keys, connections, _time, NullLogger<UserCatalog>.Instance, new UserKeyRotation(_db, _kdf, _time, NullLogger<UserKeyRotation>.Instance));
    }

    private IMongoCollection<BsonDocument> Raw(string collection) => _db.GetCollection<BsonDocument>(collection);

    private sealed record Account(User User, byte[] Key, string VaultId);

    /// <summary>A new user, signed in, with a drive "Laufwerk" and an ordinary vault "Arbeit".</summary>
    private async Task<Account> AccountAsync()
    {
        var users = Users();
        var username = "u" + Guid.NewGuid().ToString("N")[..12];
        await users.CreateAsync(username, Password, Roles.User, Ct);
        var (user, key, readAt) = (await users.TrySignInAsync(username, Password, Ct))!.Value;
        var drive = await Catalog().CreateForUserAsync("Laufwerk", user.Id, key, Ct, readAt, VaultKinds.WebDav);
        await Catalog().CreateForUserAsync("Arbeit", user.Id, key, Ct, readAt);
        return new Account(user, key, drive.Id);
    }

    /// <summary>The account's vault as a process reads it (<paramref name="catalog"/>, by default a new one).</summary>
    private async Task<UnlockedVault> VaultAsync(Account a, string name = "Laufwerk", VaultCatalog? catalog = null) =>
        (await new EncryptedNoteStore(catalog ?? NewCatalog(), new UserCredential(a.User.Id, a.Key)).UnlockedVaultsAsync(Ct)).Single(v => v.Name == name).Vault;

    private DriveStore Store(VaultCatalog? catalog = null) => new(catalog ?? Catalog());

    private static DriveSettings Settings(string? token = "sync-1") =>
        new(new Uri("https://dav.example.org/remote.php/dav/files/lea/"), DavUser, DavPassword, ["/Projekte", "/Fotos"], token, DriveStatus.Ok);

    private static VaultPath V(string path) => P(path);

    private static DriveListing Listing(int files, string name = "Geheimplan Übernahme")
    {
        var map = ImmutableDictionary.CreateBuilder<VaultPath, DriveFile>();
        for (var i = 0; i < files; i++)
        {
            var server = $"/Projekte/{name} {i:D5}.md";
            map[V("/Laufwerk" + server)] = new DriveFile(server, 1000 + i, new DateTimeOffset(2026, 12, 1, 9, 0, 0, TimeSpan.Zero).AddMinutes(i), $"\"etag-{i}\"", true);
        }

        return new DriveListing(map.ToImmutable(), [V("/Laufwerk/Projekte")]);
    }

    private static DriveLinks Links() => new([new DriveLinkTarget("Zielnotiz Übernahme", 3), new DriveLinkTarget("Fotos/beach.jpg", 7)], ["Plan Übernahme"]);

    private static void AssertSameListing(DriveListing expected, DriveListing actual)
    {
        Assert.Equal(expected.Folders.OrderBy(f => f.Value), actual.Folders.OrderBy(f => f.Value));
        Assert.Equal(expected.Files.OrderBy(f => f.Key.Value).ToList(), actual.Files.OrderBy(f => f.Key.Value).ToList());
    }

    private static void AssertSameLinks(DriveLinks expected, DriveLinks actual)
    {
        Assert.Equal(expected.Targets, actual.Targets);
        Assert.Equal(expected.Aliases, actual.Aliases);
    }

    /// <summary>Whether the raw BSON of any of the vault's documents in <paramref name="collection"/> holds <paramref name="text"/>.</summary>
    private async Task<bool> AppearsAsync(string collection, string vaultId, string text)
    {
        var needle = Encoding.UTF8.GetBytes(text);
        foreach (var doc in await Raw(collection).Find(new BsonDocument("vault", vaultId)).ToListAsync(Ct))
        {
            if (doc.ToBson().AsSpan().IndexOf(needle) >= 0) return true;
        }

        return false;
    }

    [Fact]
    public async Task A_drive_is_loaded_with_its_vault_and_other_vaults_have_none()
    {
        var a = await AccountAsync();

        Assert.NotNull((await VaultAsync(a, catalog: Catalog())).Drive);
        Assert.Null((await VaultAsync(a, "Arbeit", Catalog())).Drive);
        var read = await VaultAsync(a);
        Assert.NotNull(read.Drive);
        Assert.Empty(read.Drive.Listing.Files);
        Assert.Null((await VaultAsync(a, "Arbeit")).Drive);
    }

    [Fact]
    public async Task Settings_are_sealed_and_the_password_never_appears_in_mongo()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());

        await Store().SaveSettingsAsync(vault, Settings(), Ct);
        await Store().SaveSettingsAsync(vault, Settings("sync-2") with { Status = DriveStatus.Unauthorised }, Ct);

        Assert.Equal(1, await Raw("drives").CountDocumentsAsync(new BsonDocument("vault", a.VaultId), cancellationToken: Ct));
        foreach (var secret in new[] { DavPassword, DavUser, "dav.example.org", "remote.php", "Projekte", "sync-2" })
        {
            Assert.False(await AppearsAsync("drives", a.VaultId, secret), secret);
        }

        var other = NewCatalog();
        var read = await Store(other).SettingsAsync(await VaultAsync(a, catalog: other), Ct);
        Assert.Equal(Settings().Address, read.Address);
        Assert.Equal((DavUser, DavPassword, "sync-2", DriveStatus.Unauthorised), (read.Username, read.Password, read.SyncToken, read.Status));
        Assert.Equal(["/Projekte", "/Fotos"], read.Picks);
        Assert.Equal(DriveStatus.Unauthorised, (await VaultAsync(a, catalog: other)).Drive!.Status);
        Assert.Equal(DriveStatus.Unauthorised, vault.Drive!.Status);
    }

    [Fact]
    public async Task Listing_round_trips_and_names_are_sealed()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());
        // Long enough for several parts.
        var first = Listing(6000, "Erste Fassung " + new string('x', 200));
        await Store().SaveListingAsync(vault, first, Ct);
        var parts = await Raw("drive_listings").CountDocumentsAsync(new BsonDocument("vault", a.VaultId), cancellationToken: Ct);
        Assert.True(parts > 1, $"{parts} parts");
        Assert.All(await Raw("drive_listings").Find(new BsonDocument("vault", a.VaultId)).ToListAsync(Ct), d => Assert.True(d.ToBson().Length < 4 * 1024 * 1024));

        var listing = Listing(40);
        await Store().SaveListingAsync(vault, listing, Ct);

        AssertSameListing(listing, vault.Drive!.Listing);
        Assert.Equal(1, await Raw("drive_listings").CountDocumentsAsync(new BsonDocument("vault", a.VaultId), cancellationToken: Ct));
        foreach (var name in new[] { "Geheimplan", "bernahme", "Projekte", "etag-1", "Erste Fassung" })
        {
            Assert.False(await AppearsAsync("drive_listings", a.VaultId, name), name);
        }

        AssertSameListing(listing, (await VaultAsync(a)).Drive!.Listing);
    }

    [Fact]
    public async Task Links_are_kept_per_path_sealed_and_null_removes_them()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());
        var (plan, other) = (V("/Laufwerk/Projekte/Geheimplan.md"), V("/Laufwerk/Projekte/Anderes.md"));

        await Store().SaveLinksAsync(vault, plan, Links(), Ct);
        await Store().SaveLinksAsync(vault, other, Links(), Ct);
        await Store().SaveLinksAsync(vault, other, null, Ct);

        Assert.Equal(1, await Raw("drive_links").CountDocumentsAsync(new BsonDocument("vault", a.VaultId), cancellationToken: Ct));
        foreach (var name in new[] { "Geheimplan", "Zielnotiz", "Plan ", "beach" }) Assert.False(await AppearsAsync("drive_links", a.VaultId, name), name);
        Assert.Equal([plan], vault.Drive!.Links.Keys);
        var read = (await VaultAsync(a)).Drive!;
        Assert.Equal([plan], read.Links.Keys);
        AssertSameLinks(Links(), read.Links[plan]);
    }

    [Fact]
    public async Task Rekeying_reseals_settings_listing_and_links()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());
        var plan = V("/Laufwerk/Projekte/Geheimplan.md");
        var listing = Listing(6000, "Lang " + new string('y', 200));
        await Store().SaveSettingsAsync(vault, Settings(), Ct);
        await Store().SaveListingAsync(vault, listing, Ct);
        await Store().SaveLinksAsync(vault, plan, Links(), Ct);
        var before = new Dictionary<string, List<BsonDocument>>();
        foreach (var c in new[] { "drives", "drive_listings", "drive_links" }) before[c] = await Raw(c).Find(new BsonDocument("vault", a.VaultId)).ToListAsync(Ct);

        var summary = await Catalog().RekeyAsync(a.VaultId, a.User.Id, a.Key, Ct);

        Assert.Equal(0, summary.Damaged);
        foreach (var (c, docs) in before)
        {
            var after = await Raw(c).Find(new BsonDocument("vault", a.VaultId)).ToListAsync(Ct);
            Assert.Equal(docs.Select(d => d["_id"]).Order(), after.Select(d => d["_id"]).Order());
            Assert.All(after, d => Assert.DoesNotContain(docs, o => o["_id"] == d["_id"] && (o["blob"] == d["blob"] || o["pid"] == d["pid"])));
        }

        var other = NewCatalog();
        var read = await VaultAsync(a, catalog: other);
        AssertSameListing(listing, read.Drive!.Listing);
        AssertSameLinks(Links(), read.Drive.Links[plan]);
        Assert.Equal(DavPassword, (await Store(other).SettingsAsync(read, Ct)).Password);
    }

    [Fact]
    public async Task Deleting_the_vault_deletes_all_three()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());
        await Store().SaveSettingsAsync(vault, Settings(), Ct);
        await Store().SaveListingAsync(vault, Listing(10), Ct);
        await Store().SaveLinksAsync(vault, V("/Laufwerk/Projekte/Geheimplan.md"), Links(), Ct);

        await Catalog().DeleteVaultsAsync([a.VaultId], (_, _) => Task.CompletedTask, Ct);

        foreach (var c in new[] { "drives", "drive_listings", "drive_links" })
        {
            Assert.Equal(0, await Raw(c).CountDocumentsAsync(new BsonDocument("vault", a.VaultId), cancellationToken: Ct));
        }
    }

    [Fact]
    public async Task Storage_counts_the_listing_and_links()
    {
        var a = await AccountAsync();
        var vault = await VaultAsync(a, catalog: Catalog());
        var admin = new Admin(_db, Catalog(), null!, null!, null!, null!, null!, _time, NullLogger<Admin>.Instance);

        async Task<long> BytesAsync() => (await admin.BytesByVaultAsync([a.VaultId], Ct)).GetValueOrDefault(a.VaultId);

        var empty = await BytesAsync();
        await Store().SaveSettingsAsync(vault, Settings(), Ct);
        var settings = await BytesAsync();
        await Store().SaveListingAsync(vault, Listing(500), Ct);
        var listed = await BytesAsync();
        await Store().SaveLinksAsync(vault, V("/Laufwerk/Projekte/Geheimplan.md"), Links(), Ct);
        var linked = await BytesAsync();

        Assert.True(empty < settings && settings + 500 * 50 < listed && listed < linked, $"{empty} {settings} {listed} {linked}");
    }
}
