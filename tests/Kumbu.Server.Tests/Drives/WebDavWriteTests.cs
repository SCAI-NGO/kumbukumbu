// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Server.Drives;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;

namespace Kumbu.Server.Tests.Drives;

/// <summary>The client's conditional writes against <see cref="FakeWebDav"/> (writing to drives design §3, §4, §6): what each
/// sends, that nothing is sent twice, what is a safe copy of a file, and which servers fail the check.</summary>
public sealed class WebDavWriteTests
{
    private const string Plan = "/Notes/plan.md";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static readonly DriveCredentials Chris = new(FakeWebDav.Username, FakeWebDav.Password);

    private sealed class Factory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    /// <summary>A kept version as only a test may make one: nothing was kept.</summary>
    private sealed class Kept(string path, string etag, TimeSpan age = default)
        : KeptVersion(FakeWebDav.Base, path, etag, default, System.Diagnostics.Stopwatch.GetTimestamp() - (long)(age.TotalSeconds * System.Diagnostics.Stopwatch.Frequency));

    private static (WebDavClient Client, FakeWebDav Server) Drive(ILogger<WebDavClient>? log = null)
    {
        var server = new FakeWebDav();
        server.Put(Plan, "# Plan");
        server.Put("/Photos/beach.jpg", "sand");
        var wait = TimeSpan.FromMilliseconds(300);
        return (new WebDavClient(new Factory(server), log ?? NullLogger<WebDavClient>.Instance) { WriteStallTimeout = wait, WriteAnswerTimeout = wait, ETagSettles = TimeSpan.Zero }, server);
    }

    private static Task<DavWrite> CreateAsync(WebDavClient client, string path, string text) =>
        client.CreateFileAsync(FakeWebDav.Base, Chris, path, new MemoryStream(Encoding.UTF8.GetBytes(text)), Encoding.UTF8.GetByteCount(text), Ct);

    private static async Task<string> KeepAsync(WebDavClient client, string path, long max = 1024)
    {
        var state = await client.StateAsync(FakeWebDav.Base, Chris, path, Ct);
        await using var file = await client.GetForKeepingAsync(FakeWebDav.Base, Chris, state!, max, Ct);
        return await new StreamReader(file.Content).ReadToEndAsync(Ct);
    }

    private static async Task<string> KeepingRefusedAsync(WebDavClient client) =>
        (await Assert.ThrowsAsync<DriveException>(() => KeepAsync(client, Plan))).Code;

    [Fact]
    public async Task A_new_file_goes_with_its_length_and_never_onto_an_existing_one()
    {
        var (client, server) = Drive();

        Assert.Equal(201, (await CreateAsync(client, "/Notes/né w.md", "new")).Status);
        Assert.Equal(412, (await CreateAsync(client, Plan, "mine")).Status);

        Assert.Equal("new", server.Files["/Notes/né w.md"]);
        Assert.Equal("# Plan", server.Files[Plan]);
        Assert.All(server.Writes, w => Assert.Equal(("PUT", null, "*"), (w.Method, w.IfMatch, w.IfNoneMatch)));
        Assert.Equal([3L, 4L], server.Writes.Select(w => w.Length));
    }

    [Fact]
    public async Task A_replacement_and_a_deletion_carry_the_kept_versions_etag()
    {
        var (client, server) = Drive();
        var old = server.ETagOf(Plan);

        Assert.True((await client.ReplaceFileAsync(Chris, new Kept(Plan, old), "# New"u8.ToArray(), Ct)).Succeeded);
        Assert.Equal(412, (await client.ReplaceFileAsync(Chris, new Kept(Plan, old), "# Newer"u8.ToArray(), Ct)).Status);
        Assert.Equal(412, (await client.DeleteFileAsync(Chris, new Kept(Plan, old), Ct)).Status);
        Assert.Equal("# New", server.Files[Plan]);
        Assert.True((await client.DeleteFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan)), Ct)).Succeeded);

        Assert.DoesNotContain(Plan, server.Files.Keys);
        Assert.All(server.Writes, w => Assert.Null(w.IfNoneMatch));
        Assert.All(server.Writes, w => Assert.NotNull(w.IfMatch));
    }

    [Theory]
    [InlineData(202), InlineData(400), InlineData(401), InlineData(403), InlineData(404), InlineData(409), InlineData(413), InlineData(423), InlineData(429), InlineData(500), InlineData(507)]
    public async Task Any_status_is_the_callers_to_judge(int status)
    {
        var (client, server) = Drive();
        server.WriteRefusal = status;

        var write = await CreateAsync(client, "/Notes/new.md", "new");

        Assert.Equal(status, write.Status);
        Assert.False(write.Succeeded);
        Assert.Single(server.Writes);
    }

    [Theory]
    [InlineData("https://elsewhere.example.org/x")]
    [InlineData("https://10.0.0.1/x")]
    public async Task A_redirected_write_goes_nowhere_else(string target)
    {
        var (client, server) = Drive();
        server.RedirectWritesTo = target;

        Assert.Equal(307, (await client.DeleteFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan)), Ct)).Status);
        Assert.Equal(307, (await CreateAsync(client, "/Notes/new.md", "new")).Status);

        Assert.Equal(2, server.Requests.Count);
        Assert.All(server.Requests, r => Assert.StartsWith("/Notes/", r.Path));
    }

    [Theory]
    [InlineData(true), InlineData(false)]
    public async Task A_lost_answer_is_no_status_and_no_second_request(bool made)
    {
        var (client, server) = Drive();
        server.LosesAnswer = made;

        Assert.Null((await CreateAsync(client, "/Notes/new.md", "new")).Status);

        Assert.Single(server.Writes);
        Assert.Equal(made, server.Files.ContainsKey("/Notes/new.md"));
    }

    [Theory]
    [InlineData(10), InlineData(2)]
    public async Task A_body_of_another_length_than_declared_breaks_off(long declared)
    {
        var (client, server) = Drive();

        var write = await client.CreateFileAsync(FakeWebDav.Base, Chris, "/Notes/new.md", new MemoryStream("four"u8.ToArray()), declared, Ct);

        Assert.Null(write.Status);
        Assert.DoesNotContain("/Notes/new.md", server.Files.Keys);
    }

    [Fact]
    public async Task The_state_tells_a_missing_file_from_a_server_that_makes_no_sense()
    {
        var (client, server) = Drive();

        Assert.Null(await client.StateAsync(FakeWebDav.Base, Chris, "/Notes/none.md", Ct));
        Assert.True((await client.StateAsync(FakeWebDav.Base, Chris, "/Notes", Ct))!.IsFolder);
        server.AddressGone = true;
        Assert.Equal(DriveException.Gone, (await Assert.ThrowsAsync<DriveException>(() => client.StateAsync(FakeWebDav.Base, Chris, Plan, Ct))).Code);
        server.AddressGone = false;
        server.PropfindBody = "";
        await Assert.ThrowsAsync<DriveException>(() => client.StateAsync(FakeWebDav.Base, Chris, Plan, Ct));
    }

    [Fact]
    public async Task A_file_is_kept_whole()
    {
        var (client, _) = Drive();

        Assert.Equal("# Plan", await KeepAsync(client, Plan));
    }

    [Theory]
    [InlineData("W/\"a\""), InlineData("*"), InlineData("a"), InlineData("\"a\", \"b\""), InlineData("\"\""), InlineData("\"a b\"")]
    public async Task Without_one_strong_quoted_etag_a_file_is_read_only(string etag)
    {
        var (client, server) = Drive();
        server.ListingETag = _ => etag;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));

        server.ListingETag = null;
        server.SentETag = _ => etag;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));

        server.SentETag = _ => null;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));
    }

    [Fact]
    public async Task A_copy_that_may_not_be_whole_is_refused()
    {
        var (client, server) = Drive();

        server.SentETag = _ => "\"other\"";
        Assert.Equal(DriveException.Changed, await KeepingRefusedAsync(client));
        server.SentETag = null;

        server.CutAfter = 3;
        Assert.Equal(DriveException.Unreachable, await KeepingRefusedAsync(client));
        server.CutAfter = null;

        server.GetStatus = System.Net.HttpStatusCode.PartialContent;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));
        server.GetStatus = System.Net.HttpStatusCode.NonAuthoritativeInformation;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));
        server.GetStatus = System.Net.HttpStatusCode.OK;

        server.Sizeless = true;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));
        server.Sizeless = false;

        Assert.Equal(DriveException.TooLarge, (await Assert.ThrowsAsync<DriveException>(() => KeepAsync(client, Plan, max: 5))).Code);
    }

    /// <summary>An ETag of size and whole seconds stays through a second change in the same second, which the write would then
    /// overwrite unseen.</summary>
    [Fact]
    public async Task A_file_changed_a_moment_ago_is_kept_only_once_its_etag_can_hold()
    {
        var (client, server) = Drive();
        server.LastModified = date => date.AddSeconds(-1);
        Assert.Equal(DriveException.Changed, await KeepingRefusedAsync(client));

        var reads = 0;
        server.LastModified = date => date.AddSeconds(reads++ == 0 ? -1 : -4);
        Assert.Equal("# Plan", await KeepAsync(client, Plan));
        Assert.Equal(2, reads);

        server.LastModified = date => date.AddYears(1);
        Assert.Equal("# Plan", await KeepAsync(client, Plan));

        server.LastModified = _ => null;
        Assert.Equal(DriveException.NotWritable, await KeepingRefusedAsync(client));
    }

    private static async Task<(ConditionCheck Check, string Name)> CheckAsync(WebDavClient client, FakeWebDav server)
    {
        string? name = null;
        var check = await client.CheckConditionsAsync(FakeWebDav.Base, Chris, "/Notes", n =>
        {
            Assert.Empty(server.Writes);
            name = n;
            return Task.CompletedTask;
        }, Ct);
        Assert.All(server.Writes, w => Assert.Equal(name, w.Path));
        return (check, name!);
    }

    private static readonly Dictionary<string, string> Untouched = new() { [Plan] = "# Plan", ["/Photos/beach.jpg"] = "sand" };

    [Fact]
    public async Task A_server_that_honours_conditions_passes_and_keeps_nothing_of_the_check()
    {
        var (client, server) = Drive();

        var (check, name) = await CheckAsync(client, server);

        Assert.Equal(new ConditionCheck(null, LeftBehind: false), check);
        Assert.StartsWith("/Notes/kumbu-check-", name);
        Assert.Equal(Untouched, server.Files);
    }

    [Theory]
    [InlineData("PUT If-None-Match", ConditionCheck.CreateOverwrites)]
    [InlineData("PUT If-Match", ConditionCheck.ReplaceIgnoresETag)]
    [InlineData("DELETE If-Match", ConditionCheck.DeleteIgnoresETag)]
    public async Task A_server_that_ignores_a_condition_fails(string ignored, string step)
    {
        var (client, server) = Drive();
        server.Ignores.Add(ignored);

        Assert.Equal(new ConditionCheck(step, LeftBehind: false), (await CheckAsync(client, server)).Check);
        Assert.Equal(Untouched, server.Files);
    }

    [Theory]
    [InlineData("PUT If-None-Match", ConditionCheck.ReplaceRefused)]
    [InlineData("PUT If-Match", ConditionCheck.WritesAnyway)]
    [InlineData("DELETE If-Match", ConditionCheck.WritesAnyway)]
    public async Task A_server_that_answers_412_and_writes_fails(string written, string step)
    {
        var (client, server) = Drive();
        server.WritesDespite412.Add(written);

        Assert.Equal(new ConditionCheck(step, LeftBehind: false), (await CheckAsync(client, server)).Check);
        Assert.Equal(Untouched, server.Files);
    }

    /// <summary>A server that can't just now says nothing of its conditions, at whichever step.</summary>
    [Theory]
    [InlineData(503), InlineData(500), InlineData(429), InlineData(423), InlineData(401)]
    public async Task A_server_that_cannot_just_now_is_an_error_not_a_verdict(int status)
    {
        for (var write = 1; write <= 6; write++)
        {
            var (client, server) = Drive();
            server.RefusesOnly = (write, status);

            await Assert.ThrowsAsync<DriveException>(() => CheckAsync(client, server));
            Assert.Equal(Untouched, server.Files);
        }
    }

    [Fact]
    public async Task An_etag_of_size_and_whole_seconds_fails()
    {
        var (client, server) = Drive();
        server.MakesETag = content => $"\"20370101120000-{content.Length}\"";

        Assert.Equal(ConditionCheck.ETagStays, (await CheckAsync(client, server)).Check.Failed);
    }

    [Theory]
    [InlineData(-10), InlineData(10), InlineData(null)]
    public async Task A_server_whose_times_are_not_of_one_clock_fails(int? ahead)
    {
        var (client, server) = Drive();
        server.LastModified = date => ahead is { } seconds ? date.AddSeconds(seconds) : null;

        Assert.Equal(new ConditionCheck(ConditionCheck.ClocksDiffer, LeftBehind: false), (await CheckAsync(client, server)).Check);
    }

    [Fact]
    public async Task A_test_file_made_without_a_201_is_not_called_gone()
    {
        var (client, server) = Drive();
        server.WriteAnswer = 202;

        Assert.Equal(new ConditionCheck(ConditionCheck.NotCreated, LeftBehind: true), (await CheckAsync(client, server)).Check);
    }

    [Fact]
    public async Task A_server_with_weak_etags_fails_and_the_file_goes()
    {
        var (client, server) = Drive();
        server.ListingETag = e => "W/" + e;

        Assert.Equal(new ConditionCheck(ConditionCheck.NoStrongETag, LeftBehind: false), (await CheckAsync(client, server)).Check);

        (client, server) = Drive();
        server.SentETag = e => "W/" + e;
        Assert.Equal(new ConditionCheck(ConditionCheck.NoStrongETag, LeftBehind: false), (await CheckAsync(client, server)).Check);
    }

    [Fact]
    public async Task An_etag_that_is_weak_at_first_is_waited_for()
    {
        var (client, server) = Drive();
        var asked = 0;
        server.ListingETag = e => asked++ % 2 == 0 ? "W/" + e : e;

        await CheckAsync(client, server);

        Assert.True(server.Writes.Count > 1);
    }

    [Fact]
    public async Task A_folder_that_takes_no_file_says_so()
    {
        var (client, server) = Drive();
        server.WriteRefusal = 403;

        Assert.Equal(new ConditionCheck(ConditionCheck.NotCreated, LeftBehind: false), (await CheckAsync(client, server)).Check);
        Assert.Single(server.Writes);
    }

    [Fact]
    public async Task A_server_that_stops_answering_is_an_error_not_a_verdict()
    {
        var (client, server) = Drive();
        server.LosesAnswer = false;

        await Assert.ThrowsAsync<DriveException>(() => CheckAsync(client, server));
    }

    [Theory]
    [InlineData("*"), InlineData(""), InlineData("W/\"a\""), InlineData("a"), InlineData("\"a\"\r\nX-Injected: 1"), InlineData(null)]
    public void No_kept_version_carries_an_etag_a_write_cannot_rest_on(string? etag) =>
        Assert.Throws<ArgumentException>(() => new Kept(Plan, etag!));

    [Fact]
    public async Task A_kept_version_allows_one_write_and_not_for_long()
    {
        var (client, server) = Drive();
        var once = new Kept(Plan, server.ETagOf(Plan));
        server.WriteRefusal = 423;
        Assert.Equal(423, (await client.DeleteFileAsync(Chris, once, Ct)).Status);

        await Assert.ThrowsAsync<InvalidOperationException>(() => client.DeleteFileAsync(Chris, once, Ct));
        await Assert.ThrowsAsync<InvalidOperationException>(() => client.ReplaceFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan), KeptVersion.Holds), "late"u8.ToArray(), Ct));
        Assert.Single(server.Writes);
    }

    /// <summary>However steadily its body moves: after that its version could be deleted.</summary>
    [Fact]
    public async Task A_write_by_a_kept_version_is_broken_off_at_its_deadline()
    {
        var server = new FakeWebDav { LosesAnswer = false };
        server.Put(Plan, "# Plan");
        var client = new WebDavClient(new Factory(server), NullLogger<WebDavClient>.Instance) { KeptWriteTimeout = TimeSpan.FromMilliseconds(200) };

        Assert.Null((await client.ReplaceFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan)), "# New"u8.ToArray(), Ct)).Status);
        Assert.Equal("# Plan", server.Files[Plan]);
    }

    [Fact]
    public async Task A_caller_who_leaves_after_the_write_is_told_to_look()
    {
        var (client, server) = Drive();
        using var leaves = new CancellationTokenSource();
        server.AfterWrite = leaves.Cancel;
        server.LosesAnswer = true;

        Assert.Null((await client.ReplaceFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan)), "# New"u8.ToArray(), leaves.Token)).Status);
        Assert.Equal("# New", server.Files[Plan]);

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => client.DeleteFileAsync(Chris, new Kept(Plan, server.ETagOf(Plan)), leaves.Token));
        Assert.Single(server.Writes);
    }

    /// <summary>The wall itself (ADR 0209): only the check's own file and the drive writer write, and only the step that stores
    /// a file's content makes a kept version.</summary>
    [Fact]
    public void Nothing_else_in_the_server_can_write_to_a_drive()
    {
        string[] Naming(string pattern) => [.. Directory.EnumerateFiles(Path.Combine(KumbuAppFactory.RepoRoot, "src"), "*.cs", SearchOption.AllDirectories)
            .Where(f => Regex.IsMatch(File.ReadAllText(f), pattern)).Select(f => Path.GetFileName(f)!)];
        Assert.Empty(Naming(@"\b(CreateFileAsync|ReplaceFileAsync|DeleteFileAsync)\b").Except(["WebDavClient.Writes.cs", "DriveWriter.cs"]));

        // The other ways to the drives' HTTP client: Nextcloud's sign-in, and the client itself.
        Assert.Empty(Naming(@"\bExchangeAsync\b").Except(["WebDavClient.cs", "NextcloudLogin.cs"]));
        Assert.Empty(Naming("WebDavServices\\.HttpClientName|CreateClient\\(\"webdav\"").Except(["WebDavClient.cs", "WebDavClient.Writes.cs"]));

        var makers = typeof(KeptVersion).Assembly.GetTypes().Where(t => t.IsSubclassOf(typeof(KeptVersion)));
        Assert.DoesNotContain(makers, t => !t.IsNestedPrivate || t.DeclaringType!.Name != "KeptVersions");
    }

    private sealed class Lines : ILogger<WebDavClient>
    {
        public List<string> Written { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel level) => true;
        public void Log<TState>(LogLevel level, EventId id, TState state, Exception? e, Func<TState, Exception?, string> format) => Written.Add(format(state, e) + e);
    }

    [Fact]
    public async Task The_log_names_no_file()
    {
        var log = new Lines();
        var (client, server) = Drive(log);

        await CreateAsync(client, "/Notes/secret.md", "secret");
        server.LosesAnswer = true;
        await CreateAsync(client, "/Notes/secret2.md", "secret");

        Assert.Equal(2, log.Written.Count);
        Assert.All(log.Written, l => Assert.DoesNotContain("secret", l, StringComparison.OrdinalIgnoreCase));
        Assert.All(log.Written, l => Assert.DoesNotContain("example.org", l, StringComparison.OrdinalIgnoreCase));
    }
}
