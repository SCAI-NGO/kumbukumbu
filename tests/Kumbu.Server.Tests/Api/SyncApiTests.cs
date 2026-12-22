// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Server.Accounts;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Time.Testing;
using MongoDB.Bson;
using MongoDB.Driver;
using static Kumbu.Server.Tests.Api.RestClient;

namespace Kumbu.Server.Tests.Api;

/// <summary><c>GET /api/vaults/{vault}/versions</c>: what the Obsidian plugin syncs against (sync spec §5).</summary>
[Collection("app")]
public sealed class SyncApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    // Whole seconds, as the other timed tests: MongoDB keeps milliseconds.
    private readonly FakeTimeProvider _time = new(DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds()));

    private WebApplicationFactory<Program>? _api;

    private WebApplicationFactory<Program> Api => _api ??= app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
    {
        s.RemoveAll<TimeProvider>();
        s.AddSingleton<TimeProvider>(_time);
    }));

    private VaultCatalog Catalog => Api.Services.GetRequiredService<VaultCatalog>();

    public async ValueTask DisposeAsync()
    {
        if (_api is not null) await _api.DisposeAsync();
    }

    private static string VersionsUrl(RestClient user, string? since = null) =>
        $"/api/vaults/{Uri.EscapeDataString(user.Vault)}/versions" + (since is null ? "" : $"?since={Uri.EscapeDataString(since)}");

    private static async Task<JsonNode> VersionsAsync(RestClient user, string? since = null, string? bearer = null)
    {
        using var response = await user.GetAsync(VersionsUrl(user, since), bearer);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await JsonAsync(response);
    }

    private static string[] Paths(JsonNode answer, string field = "notes") =>
        [.. answer[field]!.AsArray().Select(n => n is JsonObject o ? o["path"]!.GetValue<string>() : n!.GetValue<string>())];

    private static string Cursor(JsonNode answer) => answer["cursor"]!.GetValue<string>();

    [Fact]
    public async Task The_full_list_has_every_note_and_the_state()
    {
        var user = await NewAsync(Api);
        var b = await user.CreateAsync("b.md", "b\n");
        await user.CreateAsync("a.md", "a\n");
        await user.CreateAsync("Ä/c.md", "c\n");

        using var response = await user.GetAsync(VersionsUrl(user));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var answer = await JsonAsync(response);
        Assert.True(answer["full"]!.GetValue<bool>());
        // Text order, as ls: Ä with the A's.
        Assert.Equal(["/Arbeit/a.md", "/Arbeit/Ä/c.md", "/Arbeit/b.md"], Paths(answer));
        Assert.Equal(b, answer["notes"]![2]!["version"]!.GetValue<string>());
        Assert.Equal(0, answer["damaged"]!.GetValue<int>());
        Assert.Empty(answer["deleted"]!.AsArray());
        Assert.Matches("^[0-9a-f]{16}$", answer["state"]!.GetValue<string>());
        Assert.Equal($"\"{answer["state"]!.GetValue<string>()}\"", response.Headers.ETag!.Tag);
        Assert.Equal(_time.GetUtcNow().UtcDateTime, DateTime.Parse(Cursor(answer), null, System.Globalization.DateTimeStyles.RoundtripKind));
    }

    [Fact]
    public async Task If_none_match_answers_304_until_a_note_changes()
    {
        var user = await NewAsync(Api);
        var version = await user.CreateAsync("a.md", "a\n");
        var state = (await VersionsAsync(user))["state"]!.GetValue<string>();

        var same = await GetWithEtagAsync(user, state);
        using var _ = await user.SendAsync(HttpMethod.Put, user.Url("a.md"), new { content = "b\n", version });
        var changed = await GetWithEtagAsync(user, state);

        Assert.Equal(HttpStatusCode.NotModified, same);
        Assert.Equal(HttpStatusCode.OK, changed);
    }

    // Behind a proxy that compresses the answer, the ETag comes back weak: If-None-Match compares weakly (RFC 9110 §13.1.2).
    [Fact]
    public async Task Weak_or_listed_etag_answers_304()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var state = (await VersionsAsync(user))["state"]!.GetValue<string>();

        Assert.Equal(HttpStatusCode.NotModified, await GetWithEtagAsync(user, state, $"W/\"{state}\""));
        Assert.Equal(HttpStatusCode.NotModified, await GetWithEtagAsync(user, state, $"\"other\", W/\"{state}\""));
        Assert.Equal(HttpStatusCode.OK, await GetWithEtagAsync(user, state, "W/\"other\""));
    }

    private static async Task<HttpStatusCode> GetWithEtagAsync(RestClient user, string state, string? header = null)
    {
        using var response = await user.SendAsync(HttpMethod.Get, VersionsUrl(user), headers: new Dictionary<string, string> { ["If-None-Match"] = header ?? $"\"{state}\"" });
        return response.StatusCode;
    }

    [Fact]
    public async Task Since_lists_the_current_state_of_touched_paths()
    {
        var user = await NewAsync(Api);
        var edited = await user.CreateAsync("edited.md", "one\n");
        await user.CreateAsync("removed.md", "x\n");
        await user.CreateAsync("source.md", "s\n");
        await user.CreateAsync("still.md", "still\n");
        _time.Advance(TimeSpan.FromMinutes(10));
        var cursor = Cursor(await VersionsAsync(user));
        _time.Advance(TimeSpan.FromSeconds(1));

        using var edit = await user.SendAsync(HttpMethod.Put, user.Url("edited.md"), new { content = "two\n", version = edited });
        using var rm = await user.SendAsync(HttpMethod.Delete, user.Url("removed.md"));
        using var mv = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/source.md", to = "/Arbeit/target.md", keepLinks = true });
        Assert.True(edit.IsSuccessStatusCode && rm.IsSuccessStatusCode && mv.IsSuccessStatusCode);

        var answer = await VersionsAsync(user, cursor);

        Assert.False(answer["full"]!.GetValue<bool>());
        Assert.Equal(["/Arbeit/edited.md", "/Arbeit/target.md"], Paths(answer));
        Assert.Equal((await user.ReadAsync("edited.md"))["version"]!.GetValue<string>(), answer["notes"]![0]!["version"]!.GetValue<string>());
        Assert.Equal(["/Arbeit/removed.md", "/Arbeit/source.md"], Paths(answer, "deleted"));
        Assert.Equal((await VersionsAsync(user))["state"]!.GetValue<string>(), answer["state"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_sync_move_leaves_markdown_links_alone()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("source.md", "s\n");
        await user.CreateAsync("linking.md", "[s](source.md)\n");

        using var mv = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/source.md", to = "/Arbeit/target.md", keepLinks = true });

        Assert.True(mv.IsSuccessStatusCode);
        Assert.Equal("[s](source.md)\n", (await user.ReadAsync("linking.md"))["content"]!.GetValue<string>());
    }

    [Theory]
    [InlineData(4, true)]
    [InlineData(6, false)]
    public async Task Since_overlaps_by_five_minutes(int minutes, bool listed)
    {
        var user = await NewAsync(Api);
        _time.Advance(TimeSpan.FromMinutes(1));
        await user.CreateAsync("a.md", "a\n");
        _time.Advance(TimeSpan.FromMinutes(minutes));
        var cursor = Cursor(await VersionsAsync(user));

        var answer = await VersionsAsync(user, cursor);

        Assert.False(answer["full"]!.GetValue<bool>());
        Assert.Equal(listed ? ["/Arbeit/a.md"] : [], Paths(answer));
    }

    [Fact]
    public async Task Since_before_the_horizon_answers_the_full_list()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var cursor = Cursor(await VersionsAsync(user));
        // The vault is locked when idle, and unlocked again by the next request: what changed in between, the server can't tell.
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();
        var fresh = await user.SignInAgainAsync();

        var answer = await VersionsAsync(fresh, cursor);

        Assert.True(answer["full"]!.GetValue<bool>());
        Assert.Equal(["/Arbeit/a.md"], Paths(answer));
    }

    [Fact]
    public async Task A_cursor_older_than_25_days_or_in_the_future_or_garbled_answers_the_full_list()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var now = _time.GetUtcNow().UtcDateTime;

        foreach (var since in new[] { now.AddDays(-26).ToString("O"), now.AddMinutes(10).ToString("O"), "yesterday", "" })
        {
            var answer = await VersionsAsync(user, since);
            Assert.True(answer["full"]!.GetValue<bool>(), since);
            Assert.Equal(["/Arbeit/a.md"], Paths(answer));
        }
    }

    [Fact]
    public async Task Damaged_notes_are_counted()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        await user.CreateAsync("b.md", "b\n");
        var before = await VersionsAsync(user);
        var vaultId = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Id;
        var notes = app.Database.GetCollection<BsonDocument>("notes");
        var one = await notes.Find(new BsonDocument("vault", vaultId)).FirstAsync(Ct);
        await notes.UpdateOneAsync(new BsonDocument("_id", one["_id"]), Builders<BsonDocument>.Update.Set("blob", new BsonBinaryData(new byte[64])), cancellationToken: Ct);
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();

        var after = await VersionsAsync(await user.SignInAgainAsync());

        Assert.Equal(1, after["damaged"]!.GetValue<int>());
        Assert.Single(after["notes"]!.AsArray());
        Assert.NotEqual(before["state"]!.GetValue<string>(), after["state"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_damaged_attachment_is_counted_only_for_a_client_that_asks_for_attachments()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        await user.CreateFileAsync("shot.png", FileApiTests.Png(4, 4));
        var before = await VersionsAsync(user);
        var vaultId = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Id;
        var records = app.Database.GetCollection<BsonDocument>("attachments");
        await records.UpdateOneAsync(new BsonDocument("vault", vaultId), Builders<BsonDocument>.Update.Set("blob", new BsonBinaryData(new byte[64])), cancellationToken: Ct);
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();

        var again = await user.SignInAgainAsync();
        var plain = await VersionsAsync(again);
        var withFiles = await JsonAsync(await again.GetAsync(AttachmentsUrl(again)));

        Assert.Equal(0, plain["damaged"]!.GetValue<int>());
        Assert.Equal(before["state"]!.GetValue<string>(), plain["state"]!.GetValue<string>());
        Assert.Equal(1, withFiles["damaged"]!.GetValue<int>());
        Assert.Equal(["/Arbeit/a.md"], Paths(withFiles));
    }

    [Fact]
    public async Task Since_never_lists_a_damaged_note_as_deleted()
    {
        var user = await NewAsync(Api);
        var version = await user.CreateAsync("a.md", "a\n");
        var cursor = Cursor(await VersionsAsync(user));
        using var edit = await user.SendAsync(HttpMethod.Put, user.Url("a.md"), new { content = "b\n", version });
        Assert.Equal(HttpStatusCode.OK, edit.StatusCode);
        var vault = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        var notes = app.Database.GetCollection<BsonDocument>("notes");
        await notes.UpdateOneAsync(new BsonDocument("vault", vault.Id), Builders<BsonDocument>.Update.Set("blob", new BsonBinaryData(new byte[64])), cancellationToken: Ct);
        await Catalog.RefreshAsync(vault, Kumbu.Core.Paths.VaultPath.Root.Child(user.Vault).Child("a.md"), Ct);

        var answer = await VersionsAsync(user, cursor);

        Assert.False(answer["full"]!.GetValue<bool>());
        Assert.Equal(1, answer["damaged"]!.GetValue<int>());
        Assert.Empty(answer["deleted"]!.AsArray());
        Assert.Empty(answer["notes"]!.AsArray());
    }

    [Fact]
    public async Task Change_times_older_than_any_cursor_it_answers_are_dropped()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var vault = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        Assert.NotEmpty(vault.ChangedAt);

        _time.Advance(Kumbu.Server.Api.SyncApi.MaxCursorAge + Kumbu.Server.Api.SyncApi.Overlap + TimeSpan.FromMinutes(1));
        vault.Touch(_time.GetUtcNow().UtcDateTime);
        Catalog.Sweep();

        Assert.Same(vault, (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault);
        Assert.Empty(vault.ChangedAt);
    }

    [Fact]
    public async Task A_write_through_an_older_object_reaches_the_current_one()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        // A request that opened the vault, and holds it while the vault is locked and opened again by another.
        var stale = new EncryptedNoteStore(Catalog, new UserCredential(user.User.Id, user.UserKey));
        Assert.Contains(user.Vault, await stale.ListVaultsAsync(Ct));
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();
        var current = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        var path = Kumbu.Core.Paths.VaultPath.Root.Child(user.Vault).Child("late.md");

        Assert.True(await stale.TryCreateAsync(new Kumbu.Core.Notes.StoredNote(path, "late\n", 1, "lea", _time.GetUtcNow().UtcDateTime, [], Ref: Kumbu.Core.Notes.WriterRef.Server), Ct));

        Assert.True(current.Notes.ContainsKey(path));
        Assert.True(current.ChangedAt.ContainsKey(path));
        var answer = await VersionsAsync(await user.SignInAgainAsync(), _time.GetUtcNow().UtcDateTime.ToString("O"));
        Assert.Contains("/Arbeit/late.md", Paths(answer));
    }

    [Fact]
    public async Task A_write_through_an_older_object_reaches_the_current_one_though_a_reencryption_gave_up_meanwhile()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var stale = new EncryptedNoteStore(Catalog, new UserCredential(user.User.Id, user.UserKey));
        Assert.Contains(user.Vault, await stale.ListVaultsAsync(Ct));
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();
        var current = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        var path = Kumbu.Core.Paths.VaultPath.Root.Child(user.Vault).Child("late.md");
        // Asked for right after the commit, it waits for the index and is given up.
        using var givesUp = new CancellationTokenSource();
        var locks = Catalog.LocksFor(current.Id);
        await locks.IndexGate.WaitAsync(Ct);
        Task? reencryption = null;
        Action<UnlockedVault, IReadOnlyList<Kumbu.Core.Paths.VaultPath>> asks = (vault, _) =>
        {
            if (vault.Id == current.Id) reencryption ??= Catalog.RekeyAsync(current.Id, "x", new byte[32], givesUp.Token);
        };
        // Told of last: what follows the write waits for the index as well.
        var recorded = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Action<string> tells = id =>
        {
            if (id == current.Id) recorded.TrySetResult();
        };
        Catalog.Written += asks;
        Catalog.NotesChanged += tells;
        try
        {
            var write = stale.TryCreateAsync(new Kumbu.Core.Notes.StoredNote(path, "late\n", 1, "lea", _time.GetUtcNow().UtcDateTime, [], Ref: Kumbu.Core.Notes.WriterRef.Server), Ct);
            await recorded.Task.WaitAsync(TimeSpan.FromSeconds(30), Ct);
            await givesUp.CancelAsync();
            locks.IndexGate.Release();
            Assert.True(await write);
        }
        finally
        {
            Catalog.Written -= asks;
            Catalog.NotesChanged -= tells;
        }

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => reencryption!);
        Assert.Same(current, Catalog.Current(current.Id));
        Assert.True(current.Notes.ContainsKey(path));
        Assert.True(current.ChangedAt.ContainsKey(path));
    }

    [Fact]
    public async Task A_committed_write_through_an_older_object_succeeds_when_reading_it_again_fails()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var stale = new EncryptedNoteStore(Catalog, new UserCredential(user.User.Id, user.UserKey));
        Assert.Contains(user.Vault, await stale.ListVaultsAsync(Ct));
        _time.Advance(TimeSpan.FromMinutes(20));
        Catalog.Sweep();
        var current = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        var path = Kumbu.Core.Paths.VaultPath.Root.Child(user.Vault).Child("late.md");
        var hints = 0;
        Action<string> counted = id =>
        {
            if (id == current.Id) Interlocked.Increment(ref hints);
        };
        Catalog.NotesChanged += counted;
        Catalog.RefreshFaultAt = () => throw new MongoDB.Driver.MongoConnectionException(new MongoDB.Driver.Core.Connections.ConnectionId(new MongoDB.Driver.Core.Servers.ServerId(new MongoDB.Driver.Core.Clusters.ClusterId(), new System.Net.DnsEndPoint("localhost", 27017))), "gone");
        try
        {
            Assert.True(await stale.TryCreateAsync(new Kumbu.Core.Notes.StoredNote(path, "late\n", 1, "lea", _time.GetUtcNow().UtcDateTime, [], Ref: Kumbu.Core.Notes.WriterRef.Server), Ct));
        }
        finally
        {
            Catalog.RefreshFaultAt = null;
            Catalog.NotesChanged -= counted;
        }

        Assert.Equal(1, hints);
        // The object that couldn't follow is let go: the next request reads the vault afresh, with the note.
        Assert.False(current.ChangedAt.ContainsKey(path));
        var reloaded = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Vault;
        Assert.NotSame(current, reloaded);
        Assert.True(reloaded.Notes.ContainsKey(path));
    }

    [Fact]
    public async Task A_pending_vault_answers_503_not_404()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var key = await user.KeyAsync("Arbeit – Obsidian Laptop", KeyRight.Write, ApiKeyKind.Device);
        var id = (await Catalog.OpenForUserAsync(user.User.Id, user.UserKey, Ct)).Single(v => v.Name == user.Vault).Id;
        Catalog.RekeyFaultAt = p => p == "after-start" ? throw new InvalidOperationException("crash after the start") : Task.CompletedTask;
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => Catalog.RekeyAsync(id, user.User.Id, user.UserKey, Ct));
        }
        finally
        {
            Catalog.RekeyFaultAt = null;
        }

        using var asSession = await user.GetAsync(VersionsUrl(user));
        using var since = await user.GetAsync(VersionsUrl(user, _time.GetUtcNow().UtcDateTime.ToString("O")));

        foreach (var response in new[] { asSession, since })
        {
            Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
            Assert.NotNull(response.Headers.RetryAfter);
        }
    }

    [Fact]
    public async Task A_key_for_another_vault_gets_404()
    {
        var owner = await NewAsync(Api);
        using var second = await owner.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Privat" });
        Assert.Equal(HttpStatusCode.Created, second.StatusCode);
        var other = await NewAsync(Api, "Fremd");
        await other.CreateAsync("secret.md", "theirs\n");
        var key = await owner.KeyAsync("Arbeit – Obsidian Laptop", KeyRight.Write, ApiKeyKind.Device);

        using var foreign = await owner.GetAsync("/api/vaults/Fremd/versions", key);
        using var notGiven = await owner.GetAsync("/api/vaults/Privat/versions", key);
        using var unknown = await owner.GetAsync("/api/vaults/Nirgends/versions", key);

        Assert.Equal(HttpStatusCode.NotFound, foreign.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, notGiven.StatusCode);
        Assert.Equal("There is no vault 'Fremd'.", await ErrorAsync(foreign));
        Assert.Equal("There is no vault 'Privat'.", await ErrorAsync(notGiven));
        Assert.Equal("There is no vault 'Nirgends'.", await ErrorAsync(unknown));

        // Deleting at a version is no way in either.
        var version = (await other.ReadAsync("secret.md"))["version"]!.GetValue<string>();
        using var delete = await owner.SendAsync(HttpMethod.Delete, $"/api/notes/Fremd/secret.md?version={version}", bearer: key);
        Assert.Equal(HttpStatusCode.NotFound, delete.StatusCode);
        Assert.Equal("There is no vault 'Fremd'.", await ErrorAsync(delete));
        Assert.Equal("theirs\n", (await other.ReadAsync("secret.md"))["content"]!.GetValue<string>());
    }

    /// <summary>The user's vaults by name, with their ids.</summary>
    private static async Task<Dictionary<string, string>> VaultIdsAsync(RestClient user)
    {
        using var response = await user.GetAsync("/api/vaults");
        return (await JsonAsync(response)).AsArray().ToDictionary(v => v!["name"]!.GetValue<string>(), v => v!["id"]!.GetValue<string>());
    }

    private static Task<HttpResponseMessage> AsVaultAsync(RestClient user, string id, HttpMethod method, string path, object? body = null, HttpContent? content = null) =>
        SendAsync(user.Api, method, path, body, user.Session, null, new Dictionary<string, string> { ["Kumbu-Vault-Id"] = id }, content);

    private static ByteArrayContent PngContent() => new(FileApiTests.Png(2, 2)) { Headers = { ContentType = new("application/octet-stream") } };

    [Fact]
    public async Task A_write_naming_one_vaults_id_under_anothers_name_is_refused()
    {
        var user = await NewAsync(Api);
        using (var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Home" })) Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var ids = await VaultIdsAsync(user);
        var version = await user.CreateAsync("plan.md", "one\n");
        var file = await user.CreateFileAsync("a.png", FileApiTests.Png(2, 2));
        var home = ids["Home"];

        var refused = new List<HttpResponseMessage>
        {
            await AsVaultAsync(user, home, HttpMethod.Get, VersionsUrl(user)),
            await AsVaultAsync(user, home, HttpMethod.Get, user.Url("plan.md")),
            await AsVaultAsync(user, home, HttpMethod.Put, user.Url("plan.md"), new { content = "for Home\n", version }),
            await AsVaultAsync(user, home, HttpMethod.Put, user.Url("new.md"), new { content = "for Home\n" }),
            await AsVaultAsync(user, home, HttpMethod.Delete, user.Url("plan.md") + $"?version={version}"),
            await AsVaultAsync(user, home, HttpMethod.Post, "/api/move", new { from = "/Arbeit/plan.md", to = "/Arbeit/moved.md", keepLinks = true }),
            await AsVaultAsync(user, home, HttpMethod.Get, user.Url("a.png", "files")),
            await AsVaultAsync(user, home, HttpMethod.Put, user.Url("b.png", "files"), content: PngContent()),
            await AsVaultAsync(user, home, HttpMethod.Delete, user.Url("a.png", "files") + $"?version={file}"),
        };

        foreach (var response in refused)
        {
            using (response)
            {
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                var error = await JsonAsync(response);
                Assert.Equal("vault-changed", error["code"]!.GetValue<string>());
                Assert.Null(error["current"]);
            }
        }

        using var listed = await user.GetAsync(AttachmentsUrl(user));
        Assert.Equal(["/Arbeit/a.png", "/Arbeit/plan.md"], Paths(await JsonAsync(listed)));
        Assert.Equal("one\n", (await user.ReadAsync("plan.md"))["content"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_write_without_a_vault_id_is_taken_as_before()
    {
        var user = await NewAsync(Api);
        var id = (await VaultIdsAsync(user))["Arbeit"];
        var version = await user.CreateAsync("plan.md", "one\n");

        using (var own = await AsVaultAsync(user, id, HttpMethod.Put, user.Url("plan.md"), new { content = "two\n", version })) Assert.Equal(HttpStatusCode.OK, own.StatusCode);
        using (var own = await AsVaultAsync(user, id, HttpMethod.Put, user.Url("b.png", "files"), content: PngContent())) Assert.Equal(HttpStatusCode.Created, own.StatusCode);
        version = (await user.ReadAsync("plan.md"))["version"]!.GetValue<string>();
        using (var plain = await user.SendAsync(HttpMethod.Put, user.Url("plan.md"), new { content = "three\n", version })) Assert.Equal(HttpStatusCode.OK, plain.StatusCode);
        using (var moved = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/plan.md", to = "/Arbeit/moved.md", keepLinks = true })) Assert.Equal(HttpStatusCode.OK, moved.StatusCode);

        Assert.Equal("three\n", (await user.ReadAsync("moved.md"))["content"]!.GetValue<string>());
    }

    private static string AttachmentsUrl(RestClient user, string? since = null) =>
        $"/api/vaults/{Uri.EscapeDataString(user.Vault)}/versions?attachments=1" + (since is null ? "" : $"&since={Uri.EscapeDataString(since)}");

    [Fact]
    public async Task Versions_without_attachments_parameter_is_unchanged()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        using var before = await user.GetAsync(VersionsUrl(user));
        var today = await before.Content.ReadAsStringAsync(Ct);
        var cursor = Cursor(JsonNode.Parse(today)!);

        // Written, moved and trashed: each enters the changed-path log, which an older plugin must never see.
        await user.CreateFileAsync("shot.png", FileApiTests.Png(4, 4));
        await user.CreateFileAsync("gone.pdf", "%PDF-1.4\n"u8.ToArray());
        using var mv = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/shot.png", to = "/Arbeit/img/shot.png" });
        using var rm = await user.SendAsync(HttpMethod.Delete, user.Url("gone.pdf", "files"));
        Assert.True(mv.IsSuccessStatusCode && rm.IsSuccessStatusCode);

        using var after = await user.GetAsync(VersionsUrl(user));
        using var since = await user.GetAsync(VersionsUrl(user, cursor));

        // The same clock, the same notes: the very same bytes, and the same ETag.
        Assert.Equal(today, await after.Content.ReadAsStringAsync(Ct));
        Assert.Equal(before.Headers.ETag, after.Headers.ETag);
        var answer = (await JsonAsync(since)).AsObject();
        Assert.Equal(["full", "cursor", "state", "damaged", "notes", "deleted"], answer.Select(p => p.Key));
        Assert.Equal(["/Arbeit/a.md"], Paths(answer));
        Assert.Equal(["path", "version"], answer["notes"]![0]!.AsObject().Select(p => p.Key));
        Assert.Empty(answer["deleted"]!.AsArray());
        Assert.DoesNotContain(".p", answer.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Versions_with_attachments_lists_them_with_kind()
    {
        var user = await NewAsync(Api);

        // An empty vault says it too: the plugin learns the server keeps attachments.
        var empty = await JsonAsync(await user.GetAsync(AttachmentsUrl(user)));
        Assert.True(empty["attachments"]!.GetValue<bool>());
        Assert.Empty(empty["notes"]!.AsArray());

        await user.CreateAsync("a.md", "a\n");
        var pdf = await user.CreateFileAsync("report.pdf", "%PDF-1.4\n"u8.ToArray());
        var png = await user.CreateFileAsync("shot.png", FileApiTests.Png(4, 4));

        using var response = await user.GetAsync(AttachmentsUrl(user));
        var full = await JsonAsync(response);

        Assert.True(full["full"]!.GetValue<bool>());
        Assert.Equal(["/Arbeit/a.md", "/Arbeit/report.pdf", "/Arbeit/shot.png"], Paths(full));
        Assert.Equal(["note", "pdf", "image"], full["notes"]!.AsArray().Select(n => n!["kind"]!.GetValue<string>()));
        Assert.Equal([pdf, png], full["notes"]!.AsArray().Skip(1).Select(n => n!["version"]!.GetValue<string>()));
        // The state covers the attachments too, so it isn't the one an older client is given.
        Assert.NotEqual((await VersionsAsync(user))["state"]!.GetValue<string>(), full["state"]!.GetValue<string>());
        Assert.Equal($"\"{full["state"]!.GetValue<string>()}\"", response.Headers.ETag!.Tag);
        using var unchanged = await user.SendAsync(HttpMethod.Get, AttachmentsUrl(user), headers: new Dictionary<string, string> { ["If-None-Match"] = response.Headers.ETag.Tag });
        Assert.Equal(HttpStatusCode.NotModified, unchanged.StatusCode);

        _time.Advance(TimeSpan.FromMinutes(10));
        var cursor = Cursor(full);
        using var rm = await user.SendAsync(HttpMethod.Delete, user.Url("report.pdf", "files"));
        using var mv = await user.SendAsync(HttpMethod.Post, "/api/move", new { from = "/Arbeit/shot.png", to = "/Arbeit/img/shot.png" });
        Assert.True(rm.IsSuccessStatusCode && mv.IsSuccessStatusCode);

        var since = await JsonAsync(await user.GetAsync(AttachmentsUrl(user, cursor)));

        Assert.False(since["full"]!.GetValue<bool>());
        Assert.True(since["attachments"]!.GetValue<bool>());
        // The folder the move made comes with its marker (ADR 0072).
        Assert.Equal(["/Arbeit/a.md", "/Arbeit/img/.vaultkeep", "/Arbeit/img/shot.png"], Paths(since));
        Assert.Equal(["note", "folder", "image"], since["notes"]!.AsArray().Select(n => n!["kind"]!.GetValue<string>()));
        Assert.Equal(["/Arbeit/report.pdf", "/Arbeit/shot.png"], Paths(since, "deleted"));
    }

    [Fact]
    public async Task Versions_with_attachments_give_each_entry_its_creation_and_last_write()
    {
        // The offline copy's file.ctime and file.mtime are the server's, so a query gives the same rows in the tab.
        var user = await NewAsync(Api);
        var created = _time.GetUtcNow().UtcDateTime;
        var version = await user.CreateAsync("a.md", "a\n");
        var png = await user.CreateFileAsync("shot.png", FileApiTests.Png(4, 4));
        var cursor = Cursor(await JsonAsync(await user.GetAsync(AttachmentsUrl(user))));
        _time.Advance(TimeSpan.FromMinutes(10));
        var written = _time.GetUtcNow().UtcDateTime;
        using (var put = await user.SendAsync(HttpMethod.Put, user.Url("a.md"), new { content = "b\n", version })) Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        using (var file = await user.PutFileAsync("shot.png", FileApiTests.Png(8, 8), png)) Assert.True(file.IsSuccessStatusCode);

        var full = (await JsonAsync(await user.GetAsync(AttachmentsUrl(user))))["notes"]!.AsArray();
        var since = (await JsonAsync(await user.GetAsync(AttachmentsUrl(user, cursor))))["notes"]!.AsArray();

        static DateTime At(JsonNode entry, string field) =>
            DateTime.Parse(entry[field]!.GetValue<string>(), null, System.Globalization.DateTimeStyles.RoundtripKind);
        foreach (var entry in full.Concat(since))
        {
            Assert.Equal(created, At(entry!, "createdAt"));
            Assert.Equal(written, At(entry!, "writtenAt"));
            Assert.Equal(DateTimeKind.Utc, At(entry!, "writtenAt").Kind);
        }
    }

    [Fact]
    public async Task Versions_with_attachments_give_each_attachment_its_size()
    {
        // The Obsidian plugin reads a file whole: the size lets it leave one over its limit in Kumbu² instead.
        var user = await NewAsync(Api);
        await user.CreateAsync("a.md", "a\n");
        var pdf = "%PDF-1.4\n"u8.ToArray();
        var png = FileApiTests.Png(4, 4);
        await user.CreateFileAsync("report.pdf", pdf);
        await user.CreateFileAsync("data.csv", "a,b\n"u8.ToArray());
        var cursor = Cursor(await JsonAsync(await user.GetAsync(AttachmentsUrl(user))));
        _time.Advance(TimeSpan.FromMinutes(10));
        await user.CreateFileAsync("shot.png", png);

        var full = (await JsonAsync(await user.GetAsync(AttachmentsUrl(user))))["notes"]!.AsArray();
        var since = (await JsonAsync(await user.GetAsync(AttachmentsUrl(user, cursor))))["notes"]!.AsArray();

        // A note has no size here: an older answer stays as it was, and a note's limit is the server's own.
        Assert.Null(full.Single(n => n!["kind"]!.GetValue<string>() == "note")!["size"]);
        long SizeOf(JsonArray list, string path) => list.Single(n => n!["path"]!.GetValue<string>() == path)!["size"]!.GetValue<long>();
        Assert.Equal(pdf.Length, SizeOf(full, "/Arbeit/report.pdf"));
        Assert.Equal(4, SizeOf(full, "/Arbeit/data.csv"));
        Assert.Equal(png.Length, SizeOf(full, "/Arbeit/shot.png"));
        Assert.Equal(png.Length, SizeOf(since, "/Arbeit/shot.png"));
    }

    [Fact]
    public async Task Old_clients_never_see_text_files()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("plan.md", "plan\n");
        await user.CreateFileAsync("_skills/x/run.py", "print(1)\n"u8.ToArray());

        var full = await JsonAsync(await user.GetAsync(AttachmentsUrl(user)));
        // The folders, by their markers (ADR 0072), but not the text file in them.
        Assert.Equal(["/Arbeit/_skills/.vaultkeep", "/Arbeit/_skills/x/.vaultkeep", "/Arbeit/plan.md"], Paths(full));

        _time.Advance(TimeSpan.FromMinutes(10));
        var cursor = Cursor(full);
        using var rm = await user.SendAsync(HttpMethod.Delete, user.Url("_skills/x/run.py", "files"));
        Assert.True(rm.IsSuccessStatusCode);

        var since = await JsonAsync(await user.GetAsync(AttachmentsUrl(user, cursor)));
        Assert.DoesNotContain("run.py", since.ToJsonString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Text_files_are_told_apart_by_the_mark_not_the_name()
    {
        var user = await RestClient.MarkedUnderAnotherNameAsync(Api);
        await user.CreateFileAsync("x/run.py", "print(1)\n"u8.ToArray());
        using (var put = await user.SendContentAsync(HttpMethod.Put, "/api/files/Skills/x/run.py", new ByteArrayContent("print(1)\n"u8.ToArray()))) Assert.Equal(HttpStatusCode.Created, put.StatusCode);

        // Each folder by its marker (ADR 0072), the text file only where it is one.
        Assert.Equal(["/Tools/x/.vaultkeep"], Paths(await JsonAsync(await user.GetAsync(AttachmentsUrl(user)))));
        var unmarked = await JsonAsync(await user.GetAsync("/api/vaults/Skills/versions?attachments=1"));
        Assert.Equal(["/Skills/x/.vaultkeep", "/Skills/x/run.py"], Paths(unmarked));
        Assert.Equal("file", unmarked["notes"]![1]!["kind"]!.GetValue<string>());
        var marked = await JsonAsync(await user.GetAsync(AttachmentsUrl(user) + "&text=1"));
        Assert.Equal("text", marked["notes"]![1]!["kind"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_client_asking_for_text_files_gets_them()
    {
        var user = await NewAsync(Api);
        await user.CreateAsync("plan.md", "plan\n");
        await user.CreateFileAsync("_skills/x/run.py", "print(1)\n"u8.ToArray());

        var full = await JsonAsync(await user.GetAsync(AttachmentsUrl(user) + "&text=1"));
        Assert.Equal(["/Arbeit/_skills/.vaultkeep", "/Arbeit/_skills/x/.vaultkeep", "/Arbeit/_skills/x/run.py", "/Arbeit/plan.md"], Paths(full));
        Assert.Equal(["folder", "folder", "text", "note"], full["notes"]!.AsArray().Select(n => n!["kind"]!.GetValue<string>()));

        _time.Advance(TimeSpan.FromMinutes(10));
        var cursor = Cursor(full);
        using var rm = await user.SendAsync(HttpMethod.Delete, user.Url("_skills/x/run.py", "files"));
        Assert.True(rm.IsSuccessStatusCode);

        var since = await JsonAsync(await user.GetAsync(AttachmentsUrl(user, cursor) + "&text=1"));
        Assert.Equal(["/Arbeit/_skills/x/run.py"], Paths(since, "deleted"));
    }
}
