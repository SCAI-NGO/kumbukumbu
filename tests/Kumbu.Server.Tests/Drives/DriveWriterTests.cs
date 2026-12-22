// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Immutable;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Kumbu.Core.Paths;
using Kumbu.Server.Accounts;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The one way onto a drive (writing to drives design §3, §4, §6, its §11's cases). Every test that expects nothing
/// written compares the server's files and counts the writes it was sent.</summary>
[Collection("app")]
public sealed class DriveWriterTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Plan = "# Plan\nThe plan.\n";

    private static readonly HiddenDrives None = HiddenDrives.None;

    private readonly List<WebApplicationFactory<Program>> _hosts = [];
    private readonly Lines _log = new();

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    public async ValueTask DisposeAsync()
    {
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    private sealed class Lines : ILoggerProvider, ILogger
    {
        public System.Collections.Concurrent.ConcurrentQueue<string> Written { get; } = [];
        public ILogger CreateLogger(string categoryName) => this;
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) => Written.Enqueue(format(state, e) + e);
        public void Dispose() { }
    }

    private sealed record World(WebApplicationFactory<Program> Host, RestClient User, FakeWebDav Server, UnlockedVault Drive)
    {
        public T Get<T>() where T : notnull => Host.Services.GetRequiredService<T>();

        public DriveWriter Writer => Get<DriveWriter>();

        public DriveOwner Owner => new(User.User.Id, User.UserKey);

        public DriveJob Job => new(Drive, Owner);

        public string ETag(string path) => Server.ETagOf(path);

        public DriveTextVersion Version(string path) => DriveText.Read(Encoding.UTF8.GetBytes(Server.Files[path]), ETag(path)).Version;

        public Task<DriveWritten> ReplaceAsync(string text, DriveTextVersion? based = null) => Writer.ReplaceAsync(Job, P("/Cloud/Notes/plan.md"), based ?? Version("/Notes/plan.md"), text, Ct);

        public Task<DriveWritten> DeleteAsync(string path = "/Notes/beach.jpg", string? etag = null) => Writer.DeleteAsync(Job, P("/Cloud" + path), etag ?? ETag(path), Ct);

        public Task<DriveWritten> CreateAsync(string path, string text) =>
            Writer.CreateAsync(Job, P("/Cloud" + path), new MemoryStream(Encoding.UTF8.GetBytes(text)), Encoding.UTF8.GetByteCount(text), Ct);

        public Task<IReadOnlyList<KeptVersionInfo>> KeptAsync() => Get<KeptVersions>().ListAsync(Owner, null, None, Ct);

        public Task<IReadOnlyList<DriveWriteEntry>> RecordAsync() => Get<DriveRecord>().ListAsync(Owner, null, None, null, 50, Ct);

        public async Task<string> ReadKeptAsync(string id)
        {
            var (_, content) = (await Get<KeptVersions>().OpenAsync(Owner, id, None, Ct))!.Value;
            using var reader = new StreamReader(content);
            return await reader.ReadToEndAsync(Ct);
        }

        public Task<DriveSettings> SettingsAsync() => Get<DriveStore>().SettingsAsync(Drive, Ct);
    }

    /// <summary>A drive Cloud of a <see cref="FakeWebDav"/>, which picked /Notes, open for changes unless not <paramref name="allowed"/>.</summary>
    private async Task<World> WorldAsync(bool allowed = true, bool server = true, IReadOnlyList<string>? picks = null)
    {
        var fake = new FakeWebDav();
        fake.Put("/Notes/plan.md", Plan);
        fake.Put("/Notes/Sub/deep.md", "# Deep\n");
        fake.Put("/Notes/beach.jpg", "not really a picture");
        fake.Put("/Private/secret.md", "# Secret\n");
        var wait = TimeSpan.FromMilliseconds(500);
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Mounts:WebDav", "true");
            b.UseSetting("Kumbu:Drives:Writing", server ? "true" : "false");
            b.ConfigureTestServices(s =>
            {
                s.AddSingleton<ILoggerProvider>(_log);
                s.AddHttpClient(WebDavServices.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => fake);
                s.AddSingleton(sp => new WebDavClient(sp.GetRequiredService<IHttpClientFactory>(), sp.GetRequiredService<ILogger<WebDavClient>>())
                {
                    WriteStallTimeout = wait, WriteAnswerTimeout = wait, ETagSettles = TimeSpan.Zero,
                });
            });
        });
        _hosts.Add(host);
        var user = await RestClient.NewAsync(host, "Arbeit");
        var catalog = host.Services.GetRequiredService<VaultCatalog>();
        host.Services.GetRequiredService<DriveIndexer>().RunsOnItsOwn = false;
        var drive = await catalog.CreateForUserAsync("Cloud", user.User.Id, user.UserKey, Ct, kind: VaultKinds.WebDav);
        var drives = host.Services.GetRequiredService<DriveStore>();
        await drives.SaveSettingsAsync(drive, new DriveSettings(FakeWebDav.Base, FakeWebDav.Username, FakeWebDav.Password, picks ?? ["/Notes"], null, DriveStatus.Ok), Ct);
        await host.Services.GetRequiredService<DriveIndexer>().CheckAsync(drive, Ct);
        var world = new World(host, user, fake, drive);
        if (allowed && server) Assert.True((await world.Writer.AllowAsync(drive, world.Owner, true, Ct)).Allowed);
        fake.Writes.Clear();
        fake.Requests.Clear();
        return world;
    }

    /// <summary>The refusal, after which the server's files are as <paramref name="before"/> and it was sent <paramref name="writes"/> writes.</summary>
    private static async Task<string> RefusedAsync(World w, Func<Task> write, int writes = 0, IReadOnlyDictionary<string, string>? before = null)
    {
        before ??= w.Server.Files;
        var code = (await Assert.ThrowsAsync<DriveException>(write)).Code;
        Assert.Equal(before, w.Server.Files);
        Assert.Equal(writes, w.Server.Writes.Count);
        return code;
    }

    [Fact]
    public async Task A_replacement_keeps_what_it_replaces_and_tells_the_record()
    {
        var w = await WorldAsync();
        var etag = w.ETag("/Notes/plan.md");

        var written = await w.ReplaceAsync("# Plan\nBetter.\n");

        Assert.Equal("# Plan\nBetter.\n", w.Server.Files["/Notes/plan.md"]);
        Assert.Equal(etag, Assert.Single(w.Server.Writes).IfMatch);
        var kept = Assert.Single(await w.KeptAsync());
        Assert.Equal((written.Version, "Cloud", "/Notes/plan.md"), (kept.Id, kept.DriveName, kept.Path));
        Assert.Equal(Plan, await w.ReadKeptAsync(kept.Id));
        var entry = Assert.Single(await w.RecordAsync()).Details;
        Assert.Equal(new DriveWriteDetails("Cloud", "/Notes/plan.md", DriveAction.Replace, DriveOutcome.Done, null, null, kept.Id, 15), entry);
        Assert.Equal(written.File, w.Drive.Drive!.Listing.Files[P("/Cloud/Notes/plan.md")]);
        // Its write has an outcome, so she may delete it.
        Assert.True(await w.Get<KeptVersions>().DeleteOneAsync(w.Owner, kept.Id, None, Ct));
    }

    [Fact]
    public async Task A_deletion_keeps_the_file_whatever_its_type()
    {
        var w = await WorldAsync();

        var written = await w.DeleteAsync();

        Assert.Null(written.File);
        Assert.DoesNotContain("/Notes/beach.jpg", w.Server.Files.Keys);
        Assert.Equal("not really a picture", await w.ReadKeptAsync(written.Version!));
        Assert.DoesNotContain(P("/Cloud/Notes/beach.jpg"), w.Drive.Drive!.Listing.Files.Keys);
        Assert.Equal((DriveAction.Delete, DriveOutcome.Done), (Assert.Single(await w.RecordAsync()).Details.Action, (await w.RecordAsync())[0].Details.Outcome));
    }

    [Fact]
    public async Task A_new_file_is_listed_and_keeps_nothing()
    {
        var w = await WorldAsync();

        var written = await w.CreateAsync("/Notes/Sub/new.bin", "bytes");

        Assert.Equal("bytes", w.Server.Files["/Notes/Sub/new.bin"]);
        Assert.Null(written.Version);
        Assert.Equal("/Notes/Sub/new.bin", w.Drive.Drive!.Listing.Files[P("/Cloud/Notes/Sub/new.bin")].Path);
        Assert.Empty(await w.KeptAsync());
        Assert.Equal("*", Assert.Single(w.Server.Writes).IfNoneMatch);
        Assert.Equal((DriveAction.Create, 5L), (Assert.Single(await w.RecordAsync()).Details.Action, (await w.RecordAsync())[0].Details.Size));
    }

    [Fact]
    public async Task Only_markdown_and_python_are_changed()
    {
        var w = await WorldAsync();
        var based = w.Version("/Notes/beach.jpg");

        Assert.Equal(DriveException.NotWritable, await RefusedAsync(w, () => w.Writer.ReplaceAsync(w.Job, P("/Cloud/Notes/beach.jpg"), based, "x", Ct)));
    }

    // §11, 1 to 3, 10
    [Theory]
    [InlineData("changed", DriveException.Changed), InlineData("gone", DriveException.Gone), InlineData("same etag", DriveException.Changed)]
    public async Task What_is_no_longer_the_file_it_was_meant_for_is_left_alone(string how, string code)
    {
        var w = await WorldAsync();
        var based = w.Version("/Notes/plan.md");
        if (how == "changed") w.Server.Put("/Notes/plan.md", "# Someone else's\n");
        if (how == "gone") w.Server.Remove("/Notes/plan.md");
        if (how == "same etag") w.Server.Put("/Notes/plan.md", "# Someone else's\n", based.ETag);

        Assert.Equal(code, await RefusedAsync(w, () => w.ReplaceAsync("mine", based)));
        Assert.Empty(await w.KeptAsync());
        Assert.Empty(await w.RecordAsync());
        if (how != "same etag") Assert.Equal(code, await RefusedAsync(w, () => w.DeleteAsync("/Notes/plan.md", based.ETag)));
    }

    // §11, 4 and 16
    [Fact]
    public async Task Two_writers_at_once_lose_nothing()
    {
        var w = await WorldAsync();
        var based = w.Version("/Notes/plan.md");

        var both = await Task.WhenAll(new[] { "one", "two" }.Select(async t =>
        {
            try
            {
                await w.ReplaceAsync(t, based);
                return "done";
            }
            catch (DriveException e)
            {
                return e.Code;
            }
        }));

        Assert.Equal([DriveException.Changed, "done"], both.Order());
        Assert.Single(w.Server.Writes);
        Assert.Equal(Plan, await w.ReadKeptAsync(Assert.Single(await w.KeptAsync()).Id));
    }

    [Theory]
    [InlineData(true), InlineData(false)]
    public async Task A_change_between_keeping_and_writing_survives(bool delete)
    {
        var w = await WorldAsync();
        w.Server.BeforeWrite = () =>
        {
            w.Server.BeforeWrite = null;
            w.Server.Put("/Notes/plan.md", "# Someone else's\n");
        };
        var after = new Dictionary<string, string>(w.Server.Files) { ["/Notes/plan.md"] = "# Someone else's\n" };

        Assert.Equal(DriveException.Changed, await RefusedAsync(w, () => delete ? w.DeleteAsync("/Notes/plan.md") : w.ReplaceAsync("mine"), 1, after));
        Assert.Equal(DriveOutcome.NotWritten, Assert.Single(await w.RecordAsync()).Details.Outcome);
        Assert.Single(await w.KeptAsync());
    }

    // §11, 11 and 33
    [Theory]
    [InlineData(423, DriveException.Locked), InlineData(403, DriveException.Forbidden), InlineData(507, DriveException.ServerFull), InlineData(413, DriveException.TooLarge)]
    [InlineData(401, DriveException.Unauthorised), InlineData(409, DriveException.NoFolder), InlineData(400, DriveException.NotWritten), InlineData(429, DriveException.NotWritten)]
    [InlineData(500, DriveException.NotWritten), InlineData(202, DriveException.NotWritten), InlineData(204, DriveException.NotWritten), InlineData(412, DriveException.Changed)]
    public async Task A_refused_write_says_why_and_is_not_tried_again(int status, string code)
    {
        var w = await WorldAsync();
        w.Server.WriteRefusal = status;

        Assert.Equal(code, await RefusedAsync(w, () => w.ReplaceAsync("mine"), 1));
        Assert.Equal(code, await RefusedAsync(w, () => w.DeleteAsync(), 2));
        Assert.All(await w.RecordAsync(), e => Assert.Equal(DriveOutcome.NotWritten, e.Details.Outcome));
    }

    [Theory]
    [InlineData(409, DriveException.NoFolder), InlineData(412, DriveException.Changed)]
    public async Task A_refused_upload_leaves_nothing(int status, string code)
    {
        var w = await WorldAsync();
        w.Server.WriteRefusal = status;

        Assert.Equal(code, await RefusedAsync(w, () => w.CreateAsync("/Notes/new.md", "x"), 1));
    }

    // §11, 12 and 13
    [Theory]
    [InlineData("replace"), InlineData("delete"), InlineData("create")]
    public async Task After_a_lost_answer_the_server_is_looked_at(string action)
    {
        Task Write(World w) => action switch { "replace" => w.ReplaceAsync("mine"), "delete" => w.DeleteAsync(), _ => w.CreateAsync("/Notes/new.md", "mine") };

        var w = await WorldAsync();
        w.Server.LosesAnswer = true;
        if (action == "delete")
        {
            // Gone, but someone may as well have moved it.
            Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => Write(w))).Code);
            Assert.DoesNotContain(P("/Cloud/Notes/beach.jpg"), w.Drive.Drive!.Listing.Files.Keys);
        }
        else
        {
            await Write(w);
        }

        Assert.Single(w.Server.Writes);
        Assert.Equal(action == "delete" ? DriveOutcome.Unknown : DriveOutcome.Done, Assert.Single(await w.RecordAsync()).Details.Outcome);

        w = await WorldAsync();
        w.Server.LosesAnswer = false;
        Assert.Equal(DriveException.NotWritten, await RefusedAsync(w, () => Write(w), 1));

        w = await WorldAsync();
        w.Server.LosesAnswer = true;
        w.Server.BlindAfterWrites = 1;
        Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => Write(w))).Code);
        Assert.Single(w.Server.Writes);
        Assert.Equal(DriveOutcome.Unknown, Assert.Single(await w.RecordAsync()).Details.Outcome);
        // What may still be needed can't be deleted yet.
        if (action != "create") Assert.Equal(0, await w.Get<KeptVersions>().DeleteAllAsync(w.Owner, None, Ct));
    }

    [Theory]
    [InlineData(404, DriveOutcome.Unknown, DriveException.Unknown), InlineData(412, DriveOutcome.Unknown, DriveException.Unknown)]
    [InlineData(403, DriveOutcome.NotWritten, DriveException.Gone), InlineData(423, DriveOutcome.NotWritten, DriveException.Gone)]
    public async Task A_file_gone_after_a_refused_deletion_is_not_called_deleted(int status, string outcome, string code)
    {
        // Someone moves it between the look and the deletion.
        var w = await WorldAsync();
        w.Server.BeforeWrite = () => w.Server.Remove("/Notes/beach.jpg");
        w.Server.WriteRefusal = status;

        Assert.Equal(code, (await Assert.ThrowsAsync<DriveException>(() => w.DeleteAsync())).Code);

        Assert.Equal(outcome, Assert.Single(await w.RecordAsync()).Details.Outcome);
        Assert.DoesNotContain(P("/Cloud/Notes/beach.jpg"), w.Drive.Drive!.Listing.Files.Keys);
        Assert.Equal("not really a picture", await w.ReadKeptAsync(Assert.Single(await w.KeptAsync()).Id));
    }

    [Fact]
    public async Task Other_content_of_the_same_size_is_not_taken_for_ours()
    {
        var w = await WorldAsync();
        w.Server.AfterWrite = () => w.Server.Put("/Notes/plan.md", "your");

        Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => w.ReplaceAsync("mine"))).Code);
    }

    [Fact]
    public async Task An_upload_that_breaks_off_says_so()
    {
        var w = await WorldAsync();

        var e = await Assert.ThrowsAsync<DriveException>(() => w.Writer.CreateAsync(w.Job, P("/Cloud/Notes/new.md"), new MemoryStream("sho"u8.ToArray()), 10, Ct));

        Assert.Equal((DriveException.NotWritten, "The upload broke off, and the server has no file of it so far."), (e.Code, e.Message));
        Assert.DoesNotContain("/Notes/new.md", w.Server.Files.Keys);
    }

    [Theory]
    [InlineData(null, DriveException.Unknown), InlineData(204, DriveException.Unknown), InlineData(502, DriveException.Unknown), InlineData(202, DriveException.Unknown)]
    [InlineData(412, DriveException.Changed), InlineData(423, DriveException.Changed)]
    public async Task Other_content_after_the_write_is_told_by_the_answer(int? answer, string code)
    {
        var w = await WorldAsync();
        w.Server.AfterWrite = () => w.Server.Put("/Notes/plan.md", "# Someone else's\n");
        w.Server.WriteAnswer = answer;
        if (answer is null) w.Server.LosesAnswer = true;

        Assert.Equal(code, (await Assert.ThrowsAsync<DriveException>(() => w.ReplaceAsync("mine"))).Code);

        Assert.Single(w.Server.Writes);
        Assert.Equal(Plan, await w.ReadKeptAsync(Assert.Single(await w.KeptAsync()).Id));
    }

    // §11, 14
    [Fact]
    public async Task What_cannot_be_kept_is_not_written()
    {
        var w = await WorldAsync();
        w.Server.CutAfter = 3;
        Assert.Equal(DriveException.Unreachable, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        w.Server.CutAfter = null;
        w.Server.ListingETag = e => "W/" + e;
        Assert.Equal(DriveException.NotWritable, await RefusedAsync(w, () => w.DeleteAsync()));

        Assert.Empty(await w.KeptAsync());
        Assert.Empty(await w.RecordAsync());
        Assert.Equal(0, await w.Get<IMongoDatabase>().GetCollection<BsonDocument>(KeptVersions.ChunksName).CountDocumentsAsync(new BsonDocument("user", w.User.User.Id), cancellationToken: Ct));
    }

    // §11, 17
    [Fact]
    public async Task An_upload_never_lands_on_an_existing_name()
    {
        var w = await WorldAsync();
        Assert.Equal(DriveException.Exists, await RefusedAsync(w, () => w.CreateAsync("/Notes/plan.md", "mine")));

        // One the listing doesn't know, and one that appears at the last moment.
        w.Server.Put("/Notes/late.md", "# Late\n");
        Assert.Equal(DriveException.Exists, await RefusedAsync(w, () => w.CreateAsync("/Notes/late.md", "mine")));
        w.Server.BeforeWrite = () => w.Server.Put("/Notes/race.md", "# Race\n");
        Assert.Equal(DriveException.Exists, await RefusedAsync(w, () => w.CreateAsync("/Notes/race.md", "mine"), 1, new Dictionary<string, string>(w.Server.Files) { ["/Notes/race.md"] = "# Race\n" }));
    }

    // §11, 31
    [Fact]
    public async Task Names_go_as_the_server_spells_them()
    {
        var w = await WorldAsync();
        var folder = "/Notes/" + "Übung".Normalize(NormalizationForm.FormD);
        w.Server.Put(folder + "/a.md", "a");
        w.Server.Put("/Notes/" + "Öl.md".Normalize(NormalizationForm.FormD), "oil");

        await w.CreateAsync("/Notes/Übung/b.md", "b");
        Assert.Equal("b", w.Server.Files[folder + "/b.md"]);
        Assert.Equal(DriveException.Exists, await RefusedAsync(w, () => w.CreateAsync("/Notes/Öl.md", "mine"), 1));
        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.CreateAsync("/Notes/None/b.md", "mine"), 1));
        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.CreateAsync("/Private/b.md", "mine"), 1));
        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.CreateAsync("/b.md", "mine"), 1));
        Assert.Equal(DriveException.BadName, await RefusedAsync(w, () => w.CreateAsync("/Notes/a\\b.md", "mine"), 1));
    }

    [Fact]
    public async Task A_folder_unpicked_meanwhile_is_out_of_reach()
    {
        var w = await WorldAsync(picks: ["/Notes", "/Private"]);
        var settings = await w.SettingsAsync();
        await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Private"] }, Ct);
        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.ReplaceAsync("mine")));

        // While the file is being kept.
        await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings, Ct);
        w.Get<KeptVersions>().BeforeHead = () => w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Private"] }, Ct);
        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        Assert.Empty(await w.KeptAsync());
    }

    [Theory]
    [InlineData("off", true), InlineData("off", false), InlineData("unpicked", true), InlineData("unpicked", false)]
    [InlineData("marked", true), InlineData("marked", false), InlineData("removed", true), InlineData("removed", false)]
    public async Task What_changes_while_the_entry_is_written_still_stops_the_write(string what, bool replace)
    {
        var w = await WorldAsync(picks: ["/Notes", "/Private"]);
        var settings = await w.SettingsAsync();
        w.Get<DriveRecord>().BeforeEntry = async () =>
        {
            if (what == "off") await w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct);
            else if (what == "unpicked") await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Private"] }, Ct);
            else if (what == "marked") await MarkAsync(w, true);
            else
            {
                using var removed = await w.User.SendAsync(HttpMethod.Post, "/api/vaults/Cloud/delete", new { confirm = "Cloud", password = RestClient.Password });
                Assert.True(removed.IsSuccessStatusCode, await removed.Content.ReadAsStringAsync(Ct));
            }
        };
        var before = w.Server.Files;

        await Assert.ThrowsAnyAsync<Exception>(() => replace ? w.ReplaceAsync("mine") : w.CreateAsync("/Notes/new.md", "mine"));

        Assert.Equal(before, w.Server.Files);
        Assert.Empty(w.Server.Writes);
        Assert.Equal(DriveOutcome.NotWritten, Assert.Single(await w.RecordAsync()).Details.Outcome);
        Assert.Empty(await w.KeptAsync());
    }

    private static async Task MarkAsync(World w, bool readOnly)
    {
        using var response = await w.User.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Cloud", readOnly });
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Ct));
    }

    [Fact]
    public async Task A_drive_marked_read_only_takes_no_write()
    {
        var w = await WorldAsync();
        await MarkAsync(w, true);
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.DeleteAsync()));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.CreateAsync("/Notes/new.md", "mine")));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)));

        await MarkAsync(w, false);
        await w.ReplaceAsync("mine");
        Assert.Equal("mine", w.Server.Files["/Notes/plan.md"]);
    }

    [Theory]
    [InlineData(200), InlineData(204)]
    public async Task A_new_file_not_answered_as_new_may_have_replaced_one(int answer)
    {
        var w = await WorldAsync();
        w.Server.WriteAnswer = answer;

        var e = await Assert.ThrowsAsync<DriveException>(() => w.CreateAsync("/Notes/new.md", "mine"));

        Assert.Equal(DriveException.Unknown, e.Code);
        Assert.Contains("may have replaced", e.Message);
        Assert.Equal(DriveOutcome.Unknown, Assert.Single(await w.RecordAsync()).Details.Outcome);
        var writing = (await w.SettingsAsync()).Writing;
        Assert.Equal((false, ConditionCheck.CreateOverwrites), (writing.Allowed, writing.Check?.Failed));
    }

    [Fact]
    public async Task A_new_file_taken_and_gone_when_looked_for_is_unknown()
    {
        var w = await WorldAsync();
        w.Server.AfterWrite = () => w.Server.Remove("/Notes/new.md");

        Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => w.CreateAsync("/Notes/new.md", "mine"))).Code);

        Assert.Equal(DriveOutcome.Unknown, Assert.Single(await w.RecordAsync()).Details.Outcome);
        Assert.Single(w.Server.Writes);
        Assert.True((await w.SettingsAsync()).Writing.Allowed);
    }

    [Fact]
    public async Task A_stop_that_could_not_be_stored_holds_all_the_same()
    {
        var w = await WorldAsync();
        var drives = w.Get<VaultCatalog>().Drives;
        var settings = await drives.Find(d => d.Vault == w.Drive.Id).ToListAsync(Ct);
        w.Server.WriteAnswer = 204;
        w.Server.AfterWrite = () => drives.DeleteMany(d => d.Vault == w.Drive.Id);
        Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => w.CreateAsync("/Notes/new.md", "mine"))).Code);
        w.Server.AfterWrite = null;
        w.Server.WriteAnswer = null;
        await drives.InsertManyAsync(settings, cancellationToken: Ct);
        Assert.True((await w.SettingsAsync()).Writing.Allowed);

        Assert.Equal(DriveException.CheckFailed, await RefusedAsync(w, () => w.ReplaceAsync("mine"), 1));

        Assert.False((await w.SettingsAsync()).Writing.Allowed);
        Assert.True((await w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)).Allowed);
        await w.ReplaceAsync("mine");
    }

    [Fact]
    public async Task A_new_file_accepted_for_later_is_unknown_not_unwritten()
    {
        var w = await WorldAsync();
        w.Server.RefusesOnly = (1, 202);

        Assert.Equal(DriveException.Unknown, (await Assert.ThrowsAsync<DriveException>(() => w.CreateAsync("/Notes/new.md", "mine"))).Code);

        Assert.Equal(DriveOutcome.Unknown, Assert.Single(await w.RecordAsync()).Details.Outcome);
    }

    [Fact]
    public async Task A_failed_check_that_could_not_be_stored_holds_all_the_same()
    {
        var w = await WorldAsync();
        var drives = w.Get<VaultCatalog>().Drives;
        var settings = new List<SealedDocument>();
        w.Server.Ignores.Add("PUT If-Match");
        w.Server.AfterWrite = () =>
        {
            // The check names its test file first; what it finds comes last.
            settings = drives.Find(d => d.Vault == w.Drive.Id).ToList();
            drives.DeleteMany(d => d.Vault == w.Drive.Id);
            w.Server.AfterWrite = null;
        };
        await Assert.ThrowsAnyAsync<Exception>(() => w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct));
        await drives.InsertManyAsync(settings, cancellationToken: Ct);
        Assert.True((await w.SettingsAsync()).Writing.Allowed);

        Assert.Equal(DriveException.CheckFailed, await RefusedAsync(w, () => w.ReplaceAsync("mine"), w.Server.Writes.Count));

        var writing = (await w.SettingsAsync()).Writing;
        Assert.Equal((false, ConditionCheck.ReplaceIgnoresETag), (writing.Allowed, writing.Check?.Failed));
    }

    private static Task ForgetCheckAsync(World w) => w.Get<DriveStore>().ChangeWritingAsync(w.Drive, d => d with { Check = null }, Ct);

    [Theory]
    [InlineData("off", false), InlineData("marked", false), InlineData("unpicked", false)]
    [InlineData("off", true), InlineData("marked", true), InlineData("unpicked", true)]
    public async Task What_changes_meanwhile_stops_the_check_as_well(string what, bool allowing)
    {
        var w = await WorldAsync(picks: ["/Notes", "/Private"]);
        await ForgetCheckAsync(w);
        var settings = await w.SettingsAsync();
        // The first question to the server is the check's: which software it is.
        w.Server.Accepts = (user, password) =>
        {
            w.Server.Accepts = null;
            Task.Run(() => what switch
            {
                "off" => w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct),
                "marked" => MarkAsync(w, true),
                _ => w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Private"] }, Ct),
            }, Ct).GetAwaiter().GetResult();
            return user == FakeWebDav.Username && password == FakeWebDav.Password;
        };

        await RefusedAsync(w, () => allowing ? w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct) : w.ReplaceAsync("mine"));

        Assert.Empty((await w.SettingsAsync()).Writing.Left);
    }

    [Fact]
    public async Task A_test_file_left_behind_ends_the_check()
    {
        var w = await WorldAsync(allowed: false, picks: ["/Notes", "/Private"]);
        w.Server.WriteAnswer = 202;

        var writing = await w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct);

        Assert.Equal((false, ConditionCheck.NotCreated), (writing.Allowed, writing.Check?.Failed));
        Assert.Single(writing.Left);
        Assert.Single(w.Server.Writes);
    }

    [Fact]
    public async Task Without_a_folder_to_try_the_check_says_nothing_of_the_server()
    {
        var w = await WorldAsync();
        await ForgetCheckAsync(w);
        await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, await w.SettingsAsync() with { Missing = ["/Notes"] }, Ct);

        Assert.Equal(DriveException.NoFolder, await RefusedAsync(w, () => w.ReplaceAsync("mine")));

        var writing = (await w.SettingsAsync()).Writing;
        Assert.Equal((true, null), (writing.Allowed, writing.Check));
    }

    [Fact]
    public async Task A_folder_gone_since_the_listing_says_nothing_of_the_server_either()
    {
        var w = await WorldAsync();
        await ForgetCheckAsync(w);
        var version = w.Version("/Notes/plan.md");
        foreach (var file in w.Server.Files.Keys.Where(f => f.StartsWith("/Notes/", StringComparison.Ordinal))) w.Server.Remove(file);

        Assert.Equal(DriveException.NoFolder, (await Assert.ThrowsAsync<DriveException>(() => w.ReplaceAsync("mine", version))).Code);

        Assert.Empty(w.Server.Writes);
        var writing = (await w.SettingsAsync()).Writing;
        Assert.Equal((true, null), (writing.Allowed, writing.Check));
    }

    [Theory]
    [InlineData(423, DriveException.Locked), InlineData(403, DriveException.Forbidden)]
    public async Task A_refused_write_of_the_same_text_is_not_done(int refusal, string code)
    {
        var w = await WorldAsync();
        w.Server.WriteRefusal = refusal;

        Assert.Equal(code, await RefusedAsync(w, () => w.ReplaceAsync(Plan), 1));

        Assert.Equal(DriveOutcome.NotWritten, Assert.Single(await w.RecordAsync()).Details.Outcome);
    }

    [Fact]
    public async Task A_folder_unpicked_while_the_write_is_on_its_way_stays_out_of_the_listing()
    {
        var w = await WorldAsync(picks: ["/Notes", "/Private"]);
        var settings = await w.SettingsAsync();
        w.Server.BeforeWrite = () =>
        {
            w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Picks = ["/Private"] }, Ct).GetAwaiter().GetResult();
            w.Get<DriveStore>().SaveListingAsync(w.Drive, l => l with { Files = l.Files.Clear(), Folders = l.Folders.Clear() }, Ct).GetAwaiter().GetResult();
        };

        await w.CreateAsync("/Notes/new.md", "new");

        Assert.Empty(w.Drive.Drive!.Listing.Files);
    }

    // §11, 21
    [Fact]
    public async Task A_crash_after_the_write_leaves_the_version_and_an_unknown_entry()
    {
        var w = await WorldAsync();
        // The server's process as it is when the request arrived: nothing after it has run.
        (IReadOnlyList<DriveWriteEntry> Record, IReadOnlyList<KeptVersionInfo> Kept) seen = ([], []);
        w.Server.BeforeWrite = () => seen = (w.RecordAsync().GetAwaiter().GetResult(), w.KeptAsync().GetAwaiter().GetResult());

        await w.ReplaceAsync("mine");

        var entry = Assert.Single(seen.Record).Details;
        Assert.Equal((DriveOutcome.Unknown, Assert.Single(seen.Kept).Id), (entry.Outcome, entry.Version));
    }

    [Fact]
    public async Task Leaving_after_the_write_was_sent_stops_nothing()
    {
        var w = await WorldAsync();
        using var leaves = new CancellationTokenSource();
        w.Server.BeforeWrite = leaves.Cancel;

        await w.Writer.ReplaceAsync(w.Job, P("/Cloud/Notes/plan.md"), w.Version("/Notes/plan.md"), "mine", leaves.Token);

        Assert.Equal("mine", w.Server.Files["/Notes/plan.md"]);
        Assert.Equal(DriveOutcome.Done, Assert.Single(await w.RecordAsync()).Details.Outcome);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => w.Writer.DeleteAsync(w.Job, P("/Cloud/Notes/beach.jpg"), w.ETag("/Notes/beach.jpg"), leaves.Token));
        Assert.Single(w.Server.Writes);
    }

    // §11, 22
    [Fact]
    public async Task Each_switch_alone_stops_writing()
    {
        var w = await WorldAsync(server: false);
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)));

        w = await WorldAsync(allowed: false);
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.DeleteAsync()));
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.CreateAsync("/Notes/new.md", "mine")));

        w = await WorldAsync();
        w.Get<KeptVersions>().BeforeHead = () => w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct);
        Assert.Equal(DriveException.WritingOff, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
        Assert.Empty(await w.KeptAsync());
    }

    [Fact]
    public async Task A_save_of_older_settings_does_not_switch_writing_on_again()
    {
        var w = await WorldAsync();
        var older = await w.SettingsAsync();
        await w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct);

        await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, older, Ct);

        Assert.False((await w.SettingsAsync()).Writing.Allowed);
        Assert.False(w.Drive.Drive!.TakesChanges);
    }

    // §11, 5 to 9
    [Theory]
    [InlineData("PUT If-Match"), InlineData("DELETE If-Match"), InlineData("PUT If-None-Match")]
    public async Task A_server_that_ignores_conditions_stays_read_only(string ignored)
    {
        var w = await WorldAsync(allowed: false);
        w.Server.Ignores.Add(ignored);
        var before = w.Server.Files;

        var writing = await w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct);

        Assert.False(writing.Allowed);
        Assert.NotNull(writing.Check!.Failed);
        Assert.Empty(writing.Left);
        Assert.Equal(before, w.Server.Files);
        w.Server.Writes.Clear();
        Assert.Equal(DriveException.CheckFailed, await RefusedAsync(w, () => w.ReplaceAsync("mine")));
    }

    [Theory]
    [InlineData("day"), InlineData("software"), InlineData("password")]
    public async Task The_check_is_repeated_and_switches_off_what_no_longer_passes(string why)
    {
        var w = await WorldAsync();
        await w.ReplaceAsync("one");
        Assert.Single(w.Server.Writes);
        w.Server.Ignores.Add("PUT If-Match");
        if (why == "software") w.Server.Software = "Fake/2.0";
        if (why == "day") await w.Get<DriveStore>().ChangeWritingAsync(w.Drive, x => x with { Check = x.Check! with { At = x.Check.At.AddHours(-24) } }, Ct);
        if (why == "password")
        {
            w.Server.Accepts = (_, _) => true;
            await w.Get<DriveStore>().SaveSettingsAsync(w.Drive, await w.SettingsAsync() with { Password = "another" }, Ct);
        }

        var before = w.Server.Files;
        Assert.Equal(DriveException.CheckFailed, (await Assert.ThrowsAsync<DriveException>(() => w.ReplaceAsync("two"))).Code);

        Assert.Equal(before, w.Server.Files);
        Assert.False((await w.SettingsAsync()).Writing.Allowed);
    }

    [Fact]
    public async Task A_server_out_of_reach_fails_only_this_write()
    {
        var w = await WorldAsync();
        w.Server.Software = "Fake/2.0";
        w.Server.WriteRefusal = 503;

        Assert.Equal(DriveException.Unreachable, (await Assert.ThrowsAsync<DriveException>(() => w.ReplaceAsync("mine"))).Code);
        Assert.True((await w.SettingsAsync()).Writing.Allowed);
        Assert.Single((await w.SettingsAsync()).Writing.Left);

        w.Server.WriteRefusal = null;
        await w.ReplaceAsync("mine");
        // What wasn't there after all isn't named any more.
        Assert.Empty((await w.SettingsAsync()).Writing.Left);
    }

    [Fact]
    public async Task Switching_off_during_a_check_wins()
    {
        var w = await WorldAsync(allowed: false);
        w.Server.AfterWrite = () =>
        {
            w.Server.AfterWrite = null;
            w.Writer.AllowAsync(w.Drive, w.Owner, false, Ct).GetAwaiter().GetResult();
        };

        Assert.False((await w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)).Allowed);
    }

    [Fact]
    public async Task A_check_with_the_password_of_before_counts_for_nothing()
    {
        var w = await WorldAsync(allowed: false);
        w.Server.Accepts = (_, _) => true;
        w.Server.AfterWrite = () =>
        {
            w.Server.AfterWrite = null;
            var settings = w.SettingsAsync().GetAwaiter().GetResult();
            w.Get<DriveStore>().SaveSettingsAsync(w.Drive, settings with { Password = "another" }, Ct).GetAwaiter().GetResult();
        };

        await Assert.ThrowsAsync<DriveException>(() => w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct));

        var writing = (await w.SettingsAsync()).Writing;
        Assert.Equal((false, null), (writing.Allowed, writing.Check));
    }

    [Fact]
    public async Task Test_files_left_are_all_named_and_stop_further_checks_at_twenty()
    {
        var w = await WorldAsync(allowed: false);
        string[] left = [.. Enumerable.Range(0, 20).Select(n => $"/Notes/kumbu-check-{n}.txt")];
        foreach (var name in left) w.Server.Put(name, "x");
        await w.Get<DriveStore>().ChangeWritingAsync(w.Drive, x => x with { Left = left }, Ct);
        // One she can't see any more stays named, and doesn't stop the rest.
        w.Server.Forbids.Add(left[0]);

        Assert.Equal(DriveException.CheckFailed, await RefusedAsync(w, () => w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)));
        Assert.Equal(left, (await w.SettingsAsync()).Writing.Left);

        w.Server.Remove(left[1]);
        Assert.True((await w.Writer.AllowAsync(w.Drive, w.Owner, true, Ct)).Allowed);
        Assert.Equal(left.Where(l => l != left[1]), (await w.SettingsAsync()).Writing.Left);
    }

    // §11, 26
    [Fact]
    public async Task No_log_line_and_no_collection_names_the_file_or_its_text()
    {
        var w = await WorldAsync();
        w.Server.Put("/Notes/zebrafink.md", "# Quastenflosser\n");
        await w.Get<DriveIndexer>().CheckAsync(w.Drive, Ct);
        await w.Writer.ReplaceAsync(w.Job, P("/Cloud/Notes/zebrafink.md"), w.Version("/Notes/zebrafink.md"), "# Quastenflosser two\n", Ct);
        await w.CreateAsync("/Notes/zebrafink2.md", "# Quastenflosser\n");
        w.Server.WriteRefusal = 423;
        await Assert.ThrowsAsync<DriveException>(() => w.Writer.DeleteAsync(w.Job, P("/Cloud/Notes/zebrafink.md"), w.ETag("/Notes/zebrafink.md"), Ct));

        Assert.Contains(_log.Written, l => l.Contains("ended done", StringComparison.Ordinal));
        Assert.DoesNotContain(_log.Written, l => l.Contains("zebrafink", StringComparison.OrdinalIgnoreCase) || l.Contains("Quastenflosser", StringComparison.OrdinalIgnoreCase) || l.Contains("dav.example.org", StringComparison.Ordinal));
        var db = w.Get<IMongoDatabase>();
        foreach (var name in new[] { "drives", "drive_listings", KeptVersions.CollectionName, KeptVersions.ChunksName, DriveRecord.CollectionName })
        {
            foreach (var doc in await db.GetCollection<BsonDocument>(name).Find(new BsonDocument()).ToListAsync(Ct))
            {
                Assert.True(doc.ToBson().AsSpan().IndexOf("zebrafink"u8) < 0 && doc.ToBson().AsSpan().IndexOf("Quastenflosser"u8) < 0, name);
            }
        }
    }

    [Fact]
    public async Task Another_persons_drive_cannot_be_written()
    {
        var w = await WorldAsync();
        var other = await RestClient.NewAsync(w.Host, "Work");

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            w.Writer.DeleteAsync(new DriveJob(w.Drive, new DriveOwner(other.User.Id, other.UserKey)), P("/Cloud/Notes/plan.md"), w.ETag("/Notes/plan.md"), Ct));
        Assert.Empty(w.Server.Writes);
    }

    [Fact]
    public async Task The_owner_switches_it_in_the_web_app_alone()
    {
        var w = await WorldAsync(allowed: false);
        var key = await w.User.KeyAsync("agent", KeyRight.Write);
        using var byKey = await w.User.SendAsync(HttpMethod.Put, "/api/drives/Cloud/writing", new { allow = true }, key);
        Assert.Contains(byKey.StatusCode, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.Forbidden });

        async Task<JsonNode> SwitchAsync(bool allow)
        {
            using var response = await w.User.SendAsync(HttpMethod.Put, "/api/drives/Cloud/writing", new { allow });
            return await RestClient.JsonAsync(response);
        }

        var on = await SwitchAsync(true);
        Assert.True(on["writing"]!["allowed"]!.GetValue<bool>());
        Assert.NotNull(on["writing"]!["checkedAt"]);
        var off = await SwitchAsync(false);
        Assert.False(off["writing"]!["allowed"]!.GetValue<bool>());

        w.Server.Ignores.Add("PUT If-Match");
        var failed = await SwitchAsync(true);
        Assert.False(failed["writing"]!["allowed"]!.GetValue<bool>());
        Assert.Contains("read-only", failed["writing"]!["failed"]!.GetValue<string>());
    }
}
