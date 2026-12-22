// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Text.Json.Nodes;
using Kumbu.Core.Search;
using Kumbu.Server.Accounts;
using Kumbu.Server.Attachments;
using Kumbu.Server.Search;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Discreet;
using Kumbu.Server.Tests.Drives;
using Kumbu.Server.Tests.Search;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Kumbu.Server.Tests.Jobs;

/// <summary>The background jobs (background jobs design): what the server is still doing for the vaults a caller sees. Each test has a
/// host with its own embedding model and PDF sidecar, which it holds up, breaks or lets go.</summary>
[Collection("app")]
public sealed class JobsApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private readonly List<WebApplicationFactory<Program>> _hosts = [];
    private readonly TaskCompletionSource _gate = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public async ValueTask DisposeAsync()
    {
        _gate.TrySetResult();
        foreach (var host in _hosts) await host.DisposeAsync();
    }

    private WebApplicationFactory<Program> Host(FakeEmbedder embedder, FakePdfSidecar? sidecar = null)
    {
        var host = app.PublicApi.WithWebHostBuilder(b => b.ConfigureServices(s =>
        {
            s.RemoveAll<IEmbeddingDriver>();
            s.AddSingleton<IEmbeddingDriver>(embedder);
            if (sidecar is null) return;
            s.RemoveAll<IPdfSidecar>();
            s.AddSingleton<IPdfSidecar>(sidecar);
        }));
        _hosts.Add(host);
        return host;
    }

    private static SearchIndex Index(WebApplicationFactory<Program> host) => host.Services.GetRequiredService<SearchIndex>();

    private static async Task<JsonNode> OkAsync(RestClient user, string path)
    {
        using var response = await user.GetAsync(path);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Ct));
        return await RestClient.JsonAsync(response);
    }

    private static async Task<IReadOnlyList<JsonNode>> JobsAsync(RestClient user) => [.. (await OkAsync(user, "/api/jobs"))["jobs"]!.AsArray().Select(j => j!)];

    private static string? Text(JsonNode job, string name) => job[name]?.GetValue<string>();

    private static int Left(JsonNode job) => job["left"]!.GetValue<int>();

    private static string[] Paths(JsonNode files, string part) => [.. files[part]!.AsArray().Select(p => p!.GetValue<string>())];

    /// <summary>Each indexing call waits for the gate; <c>Reached</c> once the first does.</summary>
    private (FakeEmbedder Embedder, Task Reached) Held()
    {
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        return (new FakeEmbedder
        {
            BeforeEmbed = query =>
            {
                if (query) return Task.CompletedTask;
                reached.TrySetResult();
                return _gate.Task;
            },
        }, reached.Task);
    }

    [Fact]
    public async Task Indexing_counts_the_note_under_way_and_names_the_queue_in_order()
    {
        var (embedder, reached) = Held();
        var user = await RestClient.NewAsync(Host(embedder), vault: "Work");
        await user.CreateAsync("a.md", "# A\n");
        await user.CreateAsync("Sub/b.md", "# B\n");
        await user.CreateAsync("c.md", "# C\n");
        // Just written, a note isn't queued yet, but isn't indexed either.
        var settling = Assert.Single(await JobsAsync(user));
        Assert.Equal(("waiting", "settling", 3), (Text(settling, "state"), Text(settling, "reason"), Left(settling)));
        Assert.Equal(["Sub/b.md", "a.md", "c.md"], Paths(await OkAsync(user, "/api/jobs/semantic-search/Work/files"), "next").Order(StringComparer.Ordinal));

        Index(user.Api).Settle();
        await reached.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var job = Assert.Single(await JobsAsync(user));
        Assert.Equal(("semantic-search", "Work", "running", 3, 3), (Text(job, "kind"), Text(job, "vault"), Text(job, "state"), Left(job), job["total"]!.GetValue<int>()));
        var files = await OkAsync(user, "/api/jobs/semantic-search/Work/files");
        // The one under way is the queue's first; what comes after it is taken in the order shown.
        var order = Paths(files, "now").Concat(Paths(files, "next")).ToList();
        Assert.Single(Paths(files, "now"));
        Assert.Equal(["Sub/b.md", "a.md", "c.md"], order.Order(StringComparer.Ordinal));
        Assert.Equal(0, files["more"]!.GetValue<int>());
        // Written again while it is indexed, it is still one file.
        var vault = await PdfJobTests.VaultAsync(user.Api, user);
        Index(user.Api).Written(vault, vault.Notes.Keys.Where(p => p.Value == "/Work/" + order[0]));
        Assert.Equal(3, Left(Assert.Single(await JobsAsync(user))));

        _gate.SetResult();
        await Index(user.Api).IdleAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Empty(await JobsAsync(user));
        lock (embedder.Seen)
        {
            var texts = embedder.Seen.Where(s => !s.Query).Select(s => s.Text).ToList();
            var taken = order.Select(p => texts.FindIndex(t => t.Contains(p[^4..^3].ToUpperInvariant(), StringComparison.Ordinal))).ToList();
            Assert.DoesNotContain(-1, taken);
            Assert.Equal(taken.Order(), taken);
        }
    }

    [Fact]
    public async Task The_queue_names_fifty_files_and_counts_the_rest()
    {
        var (embedder, reached) = Held();
        var user = await RestClient.NewAsync(Host(embedder), vault: "Work");
        foreach (var n in Enumerable.Range(0, 53)) await user.CreateAsync($"n{n}.md", $"# Note {n}\n");
        Index(user.Api).Settle();
        await reached.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var files = await OkAsync(user, "/api/jobs/semantic-search/Work/files");

        Assert.Equal((1, 50, 2), (Paths(files, "now").Length, Paths(files, "next").Length, files["more"]!.GetValue<int>()));
    }

    [Fact]
    public async Task Asking_neither_unlocks_a_locked_vault_nor_keeps_one_open()
    {
        var w = await DriveIndexerTests.NewWorldAsync(app, "/Notes");
        w.Drive.Drive = w.Drive.Drive! with { Status = Kumbu.Server.Drives.DriveStatus.Unauthorised };
        Assert.Single(await JobsAsync(w.User), j => Text(j, "vault") == "Cloud");
        var used = w.Drive.LastUsed;
        w.Time.Advance(TimeSpan.FromMinutes(16));
        Assert.Single(await JobsAsync(w.User), j => Text(j, "vault") == "Cloud");
        Assert.Equal(used, w.Drive.LastUsed);
        w.Catalog.Sweep();
        Assert.False(w.Catalog.IsOpen(w.Drive));

        Assert.Empty(await JobsAsync(w.User));
        using (var files = await w.User.GetAsync("/api/jobs/drive-index/Cloud/files")) Assert.Equal(HttpStatusCode.NotFound, files.StatusCode);

        Assert.DoesNotContain(w.Catalog.OpenVaults, v => v.Owner == w.User.User.Id);
    }

    [Fact]
    public async Task What_is_hidden_from_agents_isnt_counted_for_them()
    {
        var (embedder, reached) = Held();
        var user = await RestClient.NewAsync(Host(embedder), vault: "Work");
        var key = await user.KeyAsync("laptop", KeyRight.Read);
        await user.CreateAsync("diary.md", "# Diary\n");
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/diary.md", notForAi = true })) Assert.Equal(HttpStatusCode.OK, marked.StatusCode);
        Assert.Equal("Nothing is running or waiting.", (await user.ShAsync("jobs", key)).Text.Trim());

        await user.CreateAsync("open.md", "# Open\n");
        Assert.Contains("1 file left to index", (await user.ShAsync("jobs", key)).Text);
        Index(user.Api).Settle();
        await reached.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        Assert.Contains("1 file left to index", (await user.ShAsync("jobs", key)).Text);
        Assert.Equal(2, Left(Assert.Single(await JobsAsync(user))));
    }

    [Fact]
    public async Task Her_own_key_refused_needs_her()
    {
        var tensorx = new ByokDriversTests.TensorX();
        var host = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Embeddings:Byok", "true");
            b.ConfigureServices(s => s.AddHttpClient(EmbeddingDrivers.HttpClientName(Byok.Provider)).ConfigurePrimaryHttpMessageHandler(() => tensorx));
        });
        _hosts.Add(host);
        var user = await RestClient.NewAsync(host, vault: "Garden");
        using (var saved = await user.SendAsync(HttpMethod.Put, "/api/account/embeddings-key", new { key = "sk-tensorx-own-key-0001" })) Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        using (var chosen = await user.SendAsync(HttpMethod.Put, "/api/vaults/Garden/embeddings", new { provider = Byok.Provider })) Assert.True(chosen.IsSuccessStatusCode);
        await Index(host).IdleAsync(TimeSpan.FromSeconds(10), Ct);
        tensorx.Refused.Add("sk-tensorx-own-key-0001");
        await user.CreateAsync("a.md", "# A\n");
        Index(host).Settle();

        await PdfJobTests.EventuallyAsync(async () => (await JobsAsync(user)).Any(j => Text(j, "reason") == "key-refused"), "the key is refused");

        var job = Assert.Single(await JobsAsync(user));
        Assert.Equal(("paused", 1, true), (Text(job, "state"), Left(job), job["needsYou"]!.GetValue<bool>()));
    }

    [Fact]
    public async Task A_model_still_loading_makes_it_wait()
    {
        var embedder = new FakeEmbedder(SemanticState.Preparing);
        var user = await RestClient.NewAsync(Host(embedder), vault: "Work");
        await user.CreateAsync("a.md", "# A\n");
        Index(user.Api).Settle();

        var job = Assert.Single(await JobsAsync(user));

        Assert.Equal(("waiting", "model-preparing", 1), (Text(job, "state"), Text(job, "reason"), Left(job)));
        embedder.BecomeReady();
        await Index(user.Api).IdleAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Empty(await JobsAsync(user));
    }

    [Fact]
    public async Task Without_semantic_search_on_the_server_there_is_nothing_to_wait_for()
    {
        var user = await RestClient.NewAsync(Host(new FakeEmbedder(SemanticState.Off)), vault: "Work");
        await user.CreateAsync("a.md", "# A\n");
        Index(user.Api).Settle();

        Assert.Equal(1, Index(user.Api).QueuedIn(await PdfJobTests.VaultAsync(user.Api, user)));
        Assert.Empty(await JobsAsync(user));
    }

    [Fact]
    public async Task What_failed_needs_the_person_until_a_retry_takes_it()
    {
        var embedder = new FakeEmbedder { Refuses = t => t.Contains("refused", StringComparison.Ordinal) };
        var alice = await RestClient.NewAsync(Host(embedder), vault: "Garden");
        var bob = await RestClient.NewAsync(alice.Api, vault: "Work");
        await alice.ShareWithAsync(bob, "Hers", MemberRole.Read);
        await alice.CreateAsync("bad.md", "refused\n");
        await alice.CreateAsync("good.md", "fine\n");
        await Index(alice.Api).IdleAsync(TimeSpan.FromSeconds(10), Ct);

        var job = Assert.Single(await JobsAsync(alice));
        Assert.Equal(("semantic-search", "failed", 1, true), (Text(job, "kind"), Text(job, "state"), Left(job), job["needsYou"]!.GetValue<bool>()));
        Assert.Equal(["bad.md"], Paths(await OkAsync(alice, "/api/jobs/semantic-search/Garden/files?failed=true"), "next"));
        Assert.Empty(Paths(await OkAsync(alice, "/api/jobs/semantic-search/Garden/files"), "next"));

        // A reader can't do anything about it.
        Assert.Empty(await JobsAsync(bob));
        using (var refused = await bob.SendAsync(HttpMethod.Post, "/api/jobs/semantic-search/Hers/retry")) Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        using (var unknown = await bob.SendAsync(HttpMethod.Post, "/api/jobs/semantic-search/Garden/retry")) Assert.Equal(HttpStatusCode.NotFound, unknown.StatusCode);

        embedder.Refuses = null;
        using (var retried = await alice.SendAsync(HttpMethod.Post, "/api/jobs/semantic-search/Garden/retry")) Assert.Equal(HttpStatusCode.NoContent, retried.StatusCode);
        await Index(alice.Api).IdleAsync(TimeSpan.FromSeconds(10), Ct);
        Assert.Empty(await JobsAsync(alice));
    }

    [Fact]
    public async Task Pdfs_wait_for_the_reader_and_are_named()
    {
        var sidecar = new FakePdfSidecar { Down = true };
        var host = Host(new FakeEmbedder(), sidecar);
        var user = await RestClient.NewAsync(host, vault: "Work");
        await user.CreateFileAsync("Papers/one.pdf", PdfJobTests.Pdf("one " + Guid.NewGuid()));

        var runner = host.Services.GetRequiredService<PdfAnalysisRunner>();
        await PdfJobTests.EventuallyAsync(() => Task.FromResult(runner.SidecarDown), "the runner finds the sidecar away");
        await Index(host).IdleAsync(TimeSpan.FromSeconds(10), Ct);

        var job = Assert.Single(await JobsAsync(user), j => Text(j, "kind") == "pdf-text");
        Assert.Equal(("waiting", "sidecar-down", 1), (Text(job, "state"), Text(job, "reason"), Left(job)));
        Assert.Equal(["Papers/one.pdf"], Paths(await OkAsync(user, "/api/jobs/pdf-text/Work/files"), "next"));

        // Failing on a PDF, the sidecar is there again.
        (sidecar.Down, sidecar.FailWith) = (false, SidecarException.Failed);
        await runner.RoundAsync(Ct);
        Assert.False(runner.SidecarDown);
    }

    [Fact]
    public async Task What_a_drives_hour_left_waits_for_its_next_check()
    {
        var w = await DriveIndexerTests.NewWorldAsync(app, "/Notes");
        w.Wire.Gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var check = w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Wire.Reached.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);
        w.Time.Advance(Kumbu.Server.Drives.DriveIndexer.IndexingTime + TimeSpan.FromMinutes(1));
        w.Wire.Gate.SetResult();
        await check;
        // Her session ended with the hour.
        var user = await w.User.SignInAgainAsync();

        var job = Assert.Single(await JobsAsync(user), j => Text(j, "kind") == "drive-index");
        Assert.Equal(("waiting", "next-check", 4 - w.Drive.Embeddings.Count), (Text(job, "state"), Text(job, "reason"), Left(job)));

        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.DoesNotContain(await JobsAsync(user), j => Text(j, "kind") == "drive-index");
    }

    [Fact]
    public async Task A_drive_says_how_far_its_index_is_and_when_its_server_refuses_the_password()
    {
        var w = await DriveIndexerTests.NewWorldAsync(app, "/Notes");
        w.Wire.Gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var check = w.Indexer.CheckAsync(w.Drive, Ct);
        await w.Wire.Reached.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var job = Assert.Single(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index");
        Assert.Equal(("Cloud", "running", 4, 4), (Text(job, "vault"), Text(job, "state"), Left(job), job["total"]!.GetValue<int>()));
        var files = await OkAsync(w.User, "/api/jobs/drive-index/Cloud/files");
        Assert.NotEmpty(Paths(files, "now"));
        Assert.Contains("Notes/plan.md", Paths(files, "now").Concat(Paths(files, "next")));

        w.Wire.Gate.SetResult();
        await check;
        Assert.DoesNotContain(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index");

        w.Drive.Drive = w.Drive.Drive! with { Status = Kumbu.Server.Drives.DriveStatus.Unauthorised };
        var stopped = Assert.Single(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index");
        Assert.Equal(("failed", "unauthorised", true), (Text(stopped, "state"), Text(stopped, "reason"), stopped["needsYou"]!.GetValue<bool>()));
        w.Drive.Drive = w.Drive.Drive! with { Status = Kumbu.Server.Drives.DriveStatus.OutOfSpace };
        Assert.Equal("out-of-space", Text(Assert.Single(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index"), "reason"));
        // Paused by the last check, but nothing holds it any more.
        w.Drive.Drive = w.Drive.Drive! with { Status = Kumbu.Server.Drives.DriveStatus.Paused };
        Assert.Equal("next-check", Text(Assert.Single(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index"), "reason"));
    }

    [Fact]
    public async Task A_drive_whose_model_doesnt_answer_says_so_and_one_refused_file_holds_up_no_other()
    {
        var embedder = new FakeEmbedder { Failure = new EmbeddingUnavailableException("down", providerDown: true) };
        var w = await DriveIndexerTests.NewWorldAsync(app, b => b.ConfigureServices(s =>
        {
            s.RemoveAll<IEmbeddingDriver>();
            s.AddSingleton<IEmbeddingDriver>(embedder);
        }), "/Notes");
        await Assert.ThrowsAnyAsync<EmbeddingUnavailableException>(() => w.Indexer.CheckAsync(w.Drive, Ct));

        var job = Assert.Single(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index");
        Assert.Equal(("waiting", "provider-down", 4), (Text(job, "state"), Text(job, "reason"), Left(job)));

        (embedder.Failure, embedder.Refuses) = (null, t => t.Contains("Deep", StringComparison.Ordinal));
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(3, w.Drive.Embeddings.Count);
        Assert.DoesNotContain(await JobsAsync(w.User), j => Text(j, "kind") == "drive-index");

        embedder.Refuses = null;
        await w.Indexer.CheckAsync(w.Drive, Ct);
        Assert.Equal(4, w.Drive.Embeddings.Count);
    }

    [Fact]
    public async Task A_vault_being_re_encrypted_is_a_job_until_it_is_done()
    {
        var host = Host(new FakeEmbedder());
        var user = await RestClient.NewAsync(host, vault: "Work");
        await user.CreateAsync("a.md", "# A\n");
        await Index(host).IdleAsync(TimeSpan.FromSeconds(10), Ct);
        var reached = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        host.Services.GetRequiredService<VaultCatalog>().RekeyFaultAt = point =>
        {
            if (point != "after-start") return Task.CompletedTask;
            reached.TrySetResult();
            return _gate.Task;
        };

        var asked = user.SendAsync(HttpMethod.Post, "/api/vaults/Work/rekey", new { password = RestClient.Password });
        await reached.Task.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var job = Assert.Single(await JobsAsync(user));
        Assert.Equal(("re-encryption", "running"), (Text(job, "kind"), Text(job, "state")));
        _gate.SetResult();
        using (var done = await asked) Assert.Equal(HttpStatusCode.OK, done.StatusCode);
        Assert.DoesNotContain(await JobsAsync(user), j => Text(j, "kind") == "re-encryption");
    }

    [Fact]
    public async Task A_hidden_vault_is_neither_listed_nor_found()
    {
        var (embedder, reached) = Held();
        var w = await HiddenWorld.NewAsync(Host(embedder));
        Index(w.Api).Settle();
        await reached.WaitAsync(TimeSpan.FromSeconds(10), Ct);
        // Bob's vault under the name she gave it, as a member of it.
        Assert.Equal(["Familie", "Tagebuch", "Work"], (await JobsAsync(w.Alice)).Select(j => Text(j, "vault")!).Order(StringComparer.Ordinal));

        await w.HideAsync();

        Assert.Equal(["Work"], (await JobsAsync(w.Alice)).Select(j => Text(j, "vault")!));
        using (var files = await w.Alice.GetAsync("/api/jobs/semantic-search/Tagebuch/files")) Assert.Equal(HttpStatusCode.NotFound, files.StatusCode);
        using (var retry = await w.Alice.SendAsync(HttpMethod.Post, "/api/jobs/semantic-search/Tagebuch/retry")) Assert.Equal(HttpStatusCode.NotFound, retry.StatusCode);
        await w.RevealAsync();
        Assert.Equal(3, (await JobsAsync(w.Alice)).Count);
    }

    [Fact]
    public async Task An_agent_asks_the_shell_and_is_refused_the_page()
    {
        var (embedder, reached) = Held();
        var user = await RestClient.NewAsync(Host(embedder), vault: "Work");
        var key = await user.KeyAsync("laptop", KeyRight.Read);
        await user.CreateAsync("a.md", "# A\n");
        Index(user.Api).Settle();
        await reached.WaitAsync(TimeSpan.FromSeconds(10), Ct);

        var (isError, text) = await user.ShAsync("jobs /Work", key);
        Assert.False(isError, text);
        Assert.Contains("/Work  semantic search: 1 file left to index", text);
        using var page = await user.GetAsync("/api/jobs", key);
        Assert.Equal(HttpStatusCode.Forbidden, page.StatusCode);
    }
}
