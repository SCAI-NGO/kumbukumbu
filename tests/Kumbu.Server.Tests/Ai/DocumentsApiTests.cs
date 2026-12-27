// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Kumbu.Core.Attachments;
using Kumbu.Server.Accounts;
using Kumbu.Server.Ai;
using Kumbu.Server.Ai.Documents;
using Kumbu.Server.Attachments;
using Kumbu.Server.Providers;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Api;
using Kumbu.Server.Tests.Attachments;
using Kumbu.Server.Tests.Sharing;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MongoDB.Bson;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Ai;

/// <summary>Notes from a PDF (understanding documents spec §3, ADR 0219): the job that reads it with the access of the session
/// that started it, what pauses and ends it, and the saving of its draft.</summary>
[Collection("app")]
public sealed partial class DocumentsApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-ant-test-key-0042";

    private readonly Reader _provider = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];
    private readonly FakePdfSidecar _sidecar = new() { Analysis = _ => Analysis(6) };

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    [GeneratedRegex(@"^Page (\d+)$", RegexOptions.Multiline)]
    private static partial Regex PageRegex();

    /// <summary>A provider with Anthropic's models that answers with a line for each page it is sent.</summary>
    private sealed class Reader : ILlmProvider
    {
        private readonly AnthropicProvider _real = new();

        public ConcurrentQueue<(int[] Pages, LlmCall Call)> Calls { get; } = [];

        /// <summary>What happens before the answer to a call for these pages: null for the usual answer.</summary>
        public Func<int[], CancellationToken, Task<LlmEvent[]?>> Script { get; set; } = (_, _) => Task.FromResult<LlmEvent[]?>(null);

        /// <summary>What is written of a page.</summary>
        public Func<int, string> Write { get; set; } = n => $"Text of page {n}.";

        public string Id => _real.Id;

        public string Name => _real.Name;

        public string KeyUrl => _real.KeyUrl;

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(KeyCheck.Good);

        /// <summary>What happens while the models are listed.</summary>
        public Func<Task>? Listing { get; set; }

        public async Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct)
        {
            if (Listing is { } listing) await listing();
            return ["claude-haiku-5-5", "claude-sonnet-5-5"];
        }

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            int[] pages = [.. call.Parts!.Where(p => p.Text is not null).Select(p => int.Parse(PageRegex().Match(p.Text!).Groups[1].Value))];
            Calls.Enqueue((pages, call));
            if (await Script(pages, ct) is { } events)
            {
                foreach (var e in events) yield return e;
                yield break;
            }

            yield return LlmEvent.Delta(string.Join("\n\n", pages.Select(Write)));
            yield return LlmEvent.Done("end_turn", 10, 3);
        }
    }

    /// <summary>A PDF of A4 pages with a figure on page 2.</summary>
    private static SidecarAnalysis Analysis(int pages)
    {
        var canned = FakePdfSidecar.Canned(pages);
        return canned with
        {
            Analysis = canned.Analysis with { Pages = [.. canned.Analysis.Pages.Select(p => p.Number == 2 ? p with { Regions = [new PdfRegion("image", 72, 100, 300, 200)] } : p)] },
        };
    }

    private WebApplicationFactory<Program> Api(int waits = 2)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:Providers:SealingKey", Convert.ToBase64String(Enumerable.Repeat((byte)9, 32).ToArray()));
            b.UseSetting("Kumbu:AiActions:Enabled", "true");
            b.ConfigureServices(services =>
            {
                services.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(_provider);
                services.RemoveAll<IPdfSidecar>().AddSingleton<IPdfSidecar>(_sidecar);
            });
        });
        _apis.Add(api);
        api.Services.GetRequiredService<DocumentReader>().Waits = [.. Enumerable.Repeat(TimeSpan.Zero, waits)];
        return api;
    }

    /// <summary>A person with an AI provider and a PDF of six pages.</summary>
    private async Task<(RestClient User, string Version)> PersonAsync(WebApplicationFactory<Program> api, string path = "Manuals/Pump manual.pdf")
    {
        var user = await RestClient.NewAsync(api);
        await ConnectAsync(user);
        return (user, await user.CreateFileAsync(path, Pdf(path)));
    }

    private static byte[] Pdf(string name) => System.Text.Encoding.UTF8.GetBytes($"%PDF-1.4\n% {name}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");

    private static async Task ConnectAsync(RestClient user)
    {
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/ai/keys/anthropic", new { key = Key });
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
    }

    private static Task<HttpResponseMessage> PostAsync(RestClient user, string version, int first = 1, int last = 6, string path = "Manuals/Pump manual.pdf", string? vault = null) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/documents", new { vault = vault ?? user.Vault, path, version, first, last, level = "quick" });

    private static async Task<string> StartAsync(RestClient user, string version, int first = 1, int last = 6, string path = "Manuals/Pump manual.pdf", string? vault = null)
    {
        using var response = await PostAsync(user, version, first, last, path, vault);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Ct));
        return (await RestClient.JsonAsync(response))["id"]!.GetValue<string>();
    }

    private static async Task<JsonNode> JobAsync(RestClient user, string id) => await RestClient.JsonAsync(await user.GetAsync($"/api/ai/documents/{id}"));

    /// <summary>The job once it is in <paramref name="state"/>.</summary>
    private static async Task<JsonNode> UntilAsync(RestClient user, string id, string state)
    {
        for (var i = 0; ; i++)
        {
            var job = await JobAsync(user, id);
            if (job["state"]!.GetValue<string>() == state) return job;
            Assert.True(i < 600, $"The job stays {job.ToJsonString()}");
            await Task.Delay(50, Ct);
        }
    }

    private static async Task<HttpStatusCode> StatusAsync(Task<HttpResponseMessage> request)
    {
        using var response = await request;
        return response.StatusCode;
    }

    private static async Task<List<JsonNode>> AcceptAsync(RestClient user, string id, string form, string folder)
    {
        using var response = await user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/accept", new { form, folder });
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Ct));
        return [.. (await response.Content.ReadAsStringAsync(Ct)).Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => JsonNode.Parse(l)!)];
    }

    private static async Task<string> NoteAsync(RestClient user, string path) =>
        (await RestClient.JsonAsync(await user.GetAsync(user.Url(path))))["content"]!.GetValue<string>();

    /// <summary>The provider holds its answer to the first call until told, and says when it is asked.</summary>
    private (Task Asked, TaskCompletionSource Go) HoldFirst()
    {
        TaskCompletionSource asked = new(TaskCreationOptions.RunContinuationsAsynchronously), go = new(TaskCreationOptions.RunContinuationsAsynchronously);
        var held = 0;
        _provider.Script = async (_, ct) =>
        {
            if (Interlocked.Exchange(ref held, 1) == 0)
            {
                asked.SetResult();
                await go.Task.WaitAsync(ct);
            }

            return null;
        };
        return (asked.Task.WaitAsync(TimeSpan.FromSeconds(30), Ct), go);
    }

    [Fact]
    public async Task A_pdf_is_read_four_pages_a_call_and_becomes_a_draft()
    {
        var (user, version) = await PersonAsync(Api());

        var id = await StartAsync(user, version);
        var job = await UntilAsync(user, id, "done");

        Assert.Equal([[1, 2, 3, 4], [5, 6]], _provider.Calls.Select(c => c.Pages));
        var first = _provider.Calls.First().Call;
        Assert.Equal(4, first.Pictures);
        Assert.Contains("Figure p2-1", string.Concat(first.Parts!.Select(p => p.Text)));
        Assert.Contains("Page 3 text", string.Concat(first.Parts!.Select(p => p.Text)));
        Assert.Contains("Text of page 4.", _provider.Calls.Last().Call.System);
        Assert.Equal(6, job["read"]!.GetValue<int>());
        Assert.Equal($"/{user.Vault}/Manuals/Pump manual.pdf", job["path"]!.GetValue<string>());
        var note = job["draft"]!["note"]!;
        Assert.Equal("Pump manual", note["name"]!.GetValue<string>());
        Assert.StartsWith("Source: [Pump manual.pdf](/Manuals/Pump%20manual.pdf), pages 1–6\n\nText of page 1.\n\nText of page 2.", note["text"]!.GetValue<string>());
        Assert.Null(job["draft"]!["folder"]);
    }

    [Fact]
    public async Task The_background_jobs_list_it_until_it_is_saved()
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, go) = HoldFirst();
        async Task<JsonNode?> ListedAsync() =>
            (await RestClient.JsonAsync(await user.GetAsync("/api/jobs")))["jobs"]!.AsArray().SingleOrDefault(j => j!["kind"]!.GetValue<string>() == "pdf-notes");

        var id = await StartAsync(user, version);
        await asked;
        var running = await ListedAsync();
        go.SetResult();
        await UntilAsync(user, id, "done");
        var done = await ListedAsync();
        await AcceptAsync(user, id, "note", "");

        Assert.Equal(("running", 6, 6, false), (running!["state"]!.GetValue<string>(), running["left"]!.GetValue<int>(), running["total"]!.GetValue<int>(), running["needsYou"]!.GetValue<bool>()));
        Assert.Equal((id, user.Vault, "Manuals/Pump manual.pdf"), (running["id"]!.GetValue<string>(), running["vault"]!.GetValue<string>(), running["path"]!.GetValue<string>()));
        Assert.Equal(("job", $"/documents/{id}"), (running["result"]!["kind"]!.GetValue<string>(), running["result"]!["url"]!.GetValue<string>()));
        Assert.Equal(("done", true, "draft"), (done!["state"]!.GetValue<string>(), done["needsYou"]!.GetValue<bool>(), done["result"]!["kind"]!.GetValue<string>()));
        Assert.Null(await ListedAsync());
    }

    [Fact]
    public async Task Nothing_of_the_document_is_stored_in_the_clear()
    {
        var (user, version) = await PersonAsync(Api());

        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");

        var stored = await app.Database.GetCollection<BsonDocument>("document_jobs").Find(new BsonDocument("_id", id)).ToListAsync(Ct);
        stored.AddRange(await app.Database.GetCollection<BsonDocument>("document_parts").Find(new BsonDocument("job", id)).ToListAsync(Ct));
        Assert.Equal(3, stored.Count);
        foreach (var bytes in stored.Select(d => System.Text.Encoding.Latin1.GetString(d.ToBson())))
        {
            Assert.DoesNotContain("Pump", bytes);
            Assert.DoesNotContain("Text of page", bytes);
        }
    }

    [Fact]
    public async Task An_answer_cut_short_is_asked_for_with_half_the_pages_and_a_page_nobody_reads_is_marked()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Script = (pages, _) => Task.FromResult<LlmEvent[]?>(pages.Contains(3) ? [LlmEvent.Delta("Half a"), LlmEvent.Done("max_tokens", 1, 1)] : null);

        var job = await UntilAsync(user, await StartAsync(user, version), "done");

        Assert.Equal([[1, 2, 3, 4], [1, 2], [3, 4], [3], [4], [5, 6]], _provider.Calls.Select(c => c.Pages));
        var text = job["draft"]!["note"]!["text"]!.GetValue<string>();
        Assert.Contains("Text of page 2.\n\n> [!warning] Page 3 is missing", text);
        Assert.Contains("Text of page 4.", text);
        Assert.DoesNotContain("Half a", text);
        Assert.Equal(3, Assert.Single(job["draft"]!["unread"]!.AsArray())!.GetValue<int>());
    }

    [Fact]
    public async Task A_busy_provider_is_asked_three_times_then_the_job_pauses_and_goes_on_where_it_was()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Script = (pages, _) => Task.FromResult<LlmEvent[]?>(pages.Contains(5) ? [LlmEvent.Failed(LlmErrors.Rate)] : null);

        var id = await StartAsync(user, version);
        var paused = await UntilAsync(user, id, "paused");
        _provider.Script = (_, _) => Task.FromResult<LlmEvent[]?>(null);
        var resumed = await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume"));
        await UntilAsync(user, id, "done");
        var again = await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume"));

        Assert.Equal("provider", paused["reason"]!.GetValue<string>());
        Assert.Equal(4, paused["read"]!.GetValue<int>());
        Assert.Equal(HttpStatusCode.NoContent, resumed);
        Assert.Equal(HttpStatusCode.Conflict, again);
        Assert.Equal([[1, 2, 3, 4], [5, 6], [5, 6], [5, 6], [5, 6]], _provider.Calls.Select(c => c.Pages));
    }

    [Fact]
    public async Task A_model_that_refuses_pictures_pauses_the_job_before_anything_is_written()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Script = (_, _) => Task.FromResult<LlmEvent[]?>([LlmEvent.Failed(LlmErrors.NoPictures)]);

        var job = await UntilAsync(user, await StartAsync(user, version), "paused");

        Assert.Equal("model", job["reason"]!.GetValue<string>());
        Assert.Equal(0, job["read"]!.GetValue<int>());
    }

    [Theory]
    [InlineData("not-for-ai", "not-for-ai")]
    [InlineData("gone", "gone")]
    [InlineData("changed", "gone")]
    public async Task What_changes_between_two_calls_ends_the_job(string what, string reason)
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, go) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        using (var changed = what switch
        {
            "not-for-ai" => await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/Manuals/Pump manual.pdf", notForAi = true }),
            "gone" => await user.SendAsync(HttpMethod.Delete, user.Url("Manuals/Pump manual.pdf", "files")),
            _ => await user.PutFileAsync("Manuals/Pump manual.pdf", Pdf("another"), version),
        }) Assert.True(changed.IsSuccessStatusCode, $"{changed.StatusCode}");
        go.SetResult();
        var job = await UntilAsync(user, id, "failed");

        Assert.Equal(reason, job["reason"]!.GetValue<string>());
        Assert.Single(_provider.Calls);
        Assert.Equal(0, await app.Database.GetCollection<BsonDocument>("document_parts").CountDocumentsAsync(new BsonDocument("job", id), cancellationToken: Ct));
    }

    [Fact]
    public async Task Signing_out_pauses_the_job_and_another_session_goes_on_with_it()
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;
        var other = await user.SignInAgainAsync();

        Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(user.SendAsync(HttpMethod.Delete, "/api/session")));
        var paused = await UntilAsync(other, id, "paused");
        Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(other.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume")));
        await UntilAsync(other, id, "done");

        Assert.Equal("signed-out", paused["reason"]!.GetValue<string>());
    }

    /// <summary>One rule for every way out: the key goes, whichever session's end it was.</summary>
    [Theory]
    [InlineData("another session")]
    [InlineData("other sessions")]
    [InlineData("password")]
    [InlineData("key")]
    public async Task Whatever_signs_the_person_out_anywhere_pauses_the_job(string what)
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;
        var other = await user.SignInAgainAsync();

        using (var ended = what switch
        {
            "another session" => await other.SendAsync(HttpMethod.Delete, "/api/session"),
            "other sessions" => await other.SendAsync(HttpMethod.Post, "/api/sessions/end-others"),
            "password" => await other.SendAsync(HttpMethod.Post, "/api/password", new { oldPassword = RestClient.Password, newPassword = RestClient.Password + "!", revokeApiKeys = false }),
            _ => await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }),
        }) Assert.True(ended.IsSuccessStatusCode, $"{ended.StatusCode}");

        Assert.Equal(("paused", "signed-out"), await StoredAsync(id));
        Assert.Single(_provider.Calls);
    }

    /// <summary>How the job is stored once it has ended, for those who can't ask any more.</summary>
    private async Task<(string State, string Reason)> StoredAsync(string id)
    {
        for (var i = 0; ; i++)
        {
            var job = await app.Database.GetCollection<BsonDocument>("document_jobs").Find(new BsonDocument("_id", id)).FirstAsync(Ct);
            if (job["state"] is { } state && state != "running" && state != "waiting") return (state.AsString, job["reason"].AsString);
            Assert.True(i < 600);
            await Task.Delay(50, Ct);
        }
    }

    [Fact]
    public async Task Signing_in_again_or_renaming_a_vault_leaves_the_job_alone()
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, go) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        using (var again = await user.SendAsync(HttpMethod.Post, "/api/session", new { username = user.Username, password = RestClient.Password })) Assert.True(again.IsSuccessStatusCode);
        var other = await user.SignInAgainAsync();
        using (var created = await other.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Second" })) Assert.True(created.IsSuccessStatusCode);
        using (var renamed = await other.SendAsync(HttpMethod.Put, "/api/vaults/Second/name", new { name = "Third" })) Assert.True(renamed.IsSuccessStatusCode, $"{renamed.StatusCode}");
        go.SetResult();

        await UntilAsync(other, id, "done");
    }

    [Fact]
    public async Task Someone_else_signing_in_over_the_session_pauses_the_job()
    {
        var api = Api();
        var (user, version) = await PersonAsync(api);
        var bob = await RestClient.NewAsync(api);
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        using (var over = await user.SendAsync(HttpMethod.Post, "/api/session", new { username = bob.Username, password = RestClient.Password })) Assert.True(over.IsSuccessStatusCode);

        Assert.Equal(("paused", "signed-out"), await StoredAsync(id));
    }

    [Fact]
    public async Task A_key_is_held_for_a_day_at_most()
    {
        var api = Api();
        var (user, version) = await PersonAsync(api);
        api.Services.GetRequiredService<DocumentJobRunner>().KeyLifetime = TimeSpan.FromMilliseconds(200);
        HoldFirst();

        var paused = await UntilAsync(user, await StartAsync(user, version), "paused");

        Assert.Equal("signed-out", paused["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_deactivated_account_reads_no_further()
    {
        var api = Api();
        var (user, version) = await PersonAsync(api);
        var admin = await RestClient.NewAsync(api, role: Roles.Admin);
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        using (var off = await admin.SendAsync(HttpMethod.Patch, $"/api/admin/users/{user.User.Id}", new { active = false })) Assert.True(off.IsSuccessStatusCode, $"{off.StatusCode}");

        Assert.Equal(("paused", "signed-out"), await StoredAsync(id));
        Assert.Single(_provider.Calls);
    }

    [Fact]
    public async Task Jobs_go_with_the_account()
    {
        var (user, version) = await PersonAsync(Api());
        var second = await user.CreateFileAsync("Second.pdf", Pdf("second"));
        await UntilAsync(user, await StartAsync(user, second, path: "Second.pdf"), "done");
        var (asked, _) = HoldFirst();
        await StartAsync(user, version);
        await asked;

        using (var gone = await user.SendAsync(HttpMethod.Post, "/api/account/delete", new { password = RestClient.Password, confirm = user.Username })) Assert.True(gone.IsSuccessStatusCode, await gone.Content.ReadAsStringAsync(Ct));

        var runner = user.Api.Services.GetRequiredService<DocumentJobRunner>();
        for (var i = 0; runner.Count > 0; i++)
        {
            Assert.True(i < 600);
            await Task.Delay(50, Ct);
        }

        foreach (var name in (string[])["document_jobs", "document_parts"])
        {
            Assert.Equal(0, await app.Database.GetCollection<BsonDocument>(name).CountDocumentsAsync(new BsonDocument("user", user.User.Id), cancellationToken: Ct));
        }
    }

    [Fact]
    public async Task A_spent_budget_pauses_the_job_until_the_next_one()
    {
        var api = Api();
        var providers = api.Services.GetRequiredService<ProviderStore>();
        const string seeded = "c_seed_anthropic";
        await providers.ReadAsync(Ct);
        try
        {
            await providers.SetKeyAsync(seeded, null, Key, Ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm].Serves = "all", Ct);
            // Room for the first call, not for a second.
            await providers.SetCapabilityAsync(Capabilities.Llm, c => c.PersonBudget = 10, Ct);
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var id = await StartAsync(user, await user.CreateFileAsync("Manuals/Pump manual.pdf", Pdf("budget")));

            var paused = await UntilAsync(user, id, "paused");
            await providers.SetCapabilityAsync(Capabilities.Llm, c => c.PersonBudget = 10_000_000, Ct);
            Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume")));
            await UntilAsync(user, id, "done");

            Assert.Equal("budget", paused["reason"]!.GetValue<string>());
            Assert.Equal(1, paused["until"]!.GetValue<DateTime>().Day);
            Assert.Equal([[1, 2, 3, 4], [5, 6]], _provider.Calls.Select(c => c.Pages));
        }
        finally
        {
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (null, null), Ct);
            await providers.SetKeyAsync(seeded, null, null, Ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument(), Ct);
        }
    }

    [Fact]
    public async Task A_job_that_would_go_on_with_a_provider_she_was_not_told_of_pauses_and_asks_when_she_resumes_it()
    {
        var api = Api();
        var providers = api.Services.GetRequiredService<ProviderStore>();
        const string seeded = "c_seed_anthropic";
        await providers.ReadAsync(Ct);
        try
        {
            await providers.SetKeyAsync(seeded, null, Key, Ct);
            await providers.ChangeAsync(seeded, c => (c.Rows[Capabilities.Llm].Serves, c.Rows[Capabilities.Llm].Own) = ("all", true), Ct);
            var (user, version) = await PersonAsync(api);
            var (asked, go) = HoldFirst();
            var id = await StartAsync(user, version);
            await asked;

            // Her own key goes meanwhile: the rest would go out on the server's.
            using (await user.SendAsync(HttpMethod.Delete, "/api/ai/keys/anthropic")) { }
            go.SetResult();
            var paused = await UntilAsync(user, id, "paused");
            using var start = await PostAsync(user, version, 5, 6);
            using var resume = await user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume");
            var refusal = await RestClient.JsonAsync(resume);
            await user.ToldAsync("anthropic");
            var resumed = await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume"));
            await UntilAsync(user, id, "done");

            Assert.Equal(("untold", 4), (paused["reason"]!.GetValue<string>(), paused["read"]!.GetValue<int>()));
            Assert.Equal((HttpStatusCode.Conflict, HttpStatusCode.Conflict), (start.StatusCode, resume.StatusCode));
            Assert.Equal(("ai-provider-untold", "anthropic"), (refusal["code"]!.GetValue<string>(), refusal["type"]!.GetValue<string>()));
            Assert.Equal(HttpStatusCode.NoContent, resumed);
            Assert.Equal([[1, 2, 3, 4], [5, 6]], _provider.Calls.Select(c => c.Pages));
        }
        finally
        {
            await providers.SetKeyAsync(seeded, null, null, Ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument(), Ct);
        }
    }

    /// <summary>What another session does while the last page of the first call is drawn.</summary>
    private Task<HttpStatusCode> WhileDrawing(Func<Task<HttpResponseMessage>> change)
    {
        var changed = new TaskCompletionSource<HttpStatusCode>(TaskCreationOptions.RunContinuationsAsynchronously);
        _sidecar.BeforePage = async page =>
        {
            if (page != 4) return;
            _sidecar.BeforePage = null;
            // Not in the job's flow, whose HttpContext a request in the test host would take.
            Task<HttpStatusCode> asked;
            using (ExecutionContext.SuppressFlow()) asked = Task.Run(() => StatusAsync(change()));
            changed.SetResult(await asked);
        };
        return changed.Task.WaitAsync(TimeSpan.FromSeconds(30), Ct);
    }

    [Theory]
    [InlineData("not-for-ai", "failed", "not-for-ai")]
    [InlineData("vault-not-for-ai", "failed", "not-for-ai")]
    [InlineData("gone", "failed", "gone")]
    [InlineData("limited", "failed", "refused")]
    [InlineData("key", "paused", "model")]
    public async Task What_changes_while_the_pages_are_drawn_keeps_them_from_the_provider(string what, string state, string reason)
    {
        var (user, version) = await PersonAsync(Api());
        var changed = WhileDrawing(() => what switch
        {
            "not-for-ai" => user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/Manuals/Pump manual.pdf", notForAi = true }),
            "vault-not-for-ai" => user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true }),
            "gone" => user.SendAsync(HttpMethod.Delete, user.Url("Manuals/Pump manual.pdf", "files")),
            "limited" => user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { policy = new { providers = new[] { "mistral" } } }),
            _ => user.SendAsync(HttpMethod.Delete, "/api/ai/keys/anthropic"),
        });

        var id = await StartAsync(user, version);
        var job = await UntilAsync(user, id, state);

        Assert.True((int)await changed is >= 200 and < 300, $"{await changed}");
        Assert.Equal(reason, job["reason"]!.GetValue<string>());
        Assert.Empty(_provider.Calls);
    }

    [Theory]
    [InlineData("not-for-ai", "not-for-ai")]
    [InlineData("vault-not-for-ai", "not-for-ai")]
    [InlineData("owners-vault-not-for-ai", "not-for-ai")]
    [InlineData("read", "refused")]
    [InlineData("revoked", "gone")]
    public async Task What_changes_while_the_models_are_listed_keeps_the_pages_from_the_provider(string what, string reason)
    {
        var api = Api();
        var (user, _) = await PersonAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan while listing"));
        Task<HttpResponseMessage> ChangeAsync() => what switch
        {
            "not-for-ai" => user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Shared/Plan.pdf", notForAi = true }),
            "vault-not-for-ai" => user.SendAsync(HttpMethod.Put, "/api/vaults/Shared/not-for-ai", new { notForAi = true }),
            "owners-vault-not-for-ai" => alice.SendAsync(HttpMethod.Put, $"/api/vaults/{alice.Vault}/not-for-ai", new { notForAi = true }),
            "read" => alice.SendAsync(HttpMethod.Put, $"/api/vaults/{alice.Vault}/memberships/{membership}/role", new { role = "read" }),
            _ => alice.SendAsync(HttpMethod.Post, $"/api/vaults/{alice.Vault}/memberships/{membership}/revoke", new { }),
        };
        var changed = new TaskCompletionSource<HttpStatusCode>(TaskCreationOptions.RunContinuationsAsynchronously);
        // The list is kept a day: forgotten once the pages are there, it is asked for again right before they go.
        _sidecar.BeforePage = page =>
        {
            if (page != 4) return Task.CompletedTask;
            _sidecar.BeforePage = null;
            Assert.IsType<MemoryCache>(api.Services.GetRequiredService<IMemoryCache>()).Compact(1);
            _provider.Listing = async () =>
            {
                _provider.Listing = null;
                Task<HttpStatusCode> asked;
                using (ExecutionContext.SuppressFlow()) asked = Task.Run(() => StatusAsync(ChangeAsync()));
                changed.SetResult(await asked);
            };
            return Task.CompletedTask;
        };

        var id = await StartAsync(user, shared, path: "Plan.pdf", vault: "Shared");

        // Nobody who left the vault sees its jobs, so the stored one is asked.
        Assert.Equal(("failed", reason), await StoredAsync(id));
        Assert.True((int)await changed.Task.WaitAsync(TimeSpan.FromSeconds(30), Ct) is >= 200 and < 300);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task A_right_taken_away_while_the_pages_are_drawn_keeps_them_from_the_provider()
    {
        var api = Api();
        var (user, _) = await PersonAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan while drawing"));
        var changed = WhileDrawing(() => alice.SendAsync(HttpMethod.Post, $"/api/vaults/{alice.Vault}/memberships/{membership}/revoke", new { }));

        var id = await StartAsync(user, shared, path: "Plan.pdf", vault: "Shared");

        // Nobody who left the vault sees its jobs, so the stored one is asked.
        Assert.Equal(("failed", "gone"), await StoredAsync(id));
        Assert.True((int)await changed is >= 200 and < 300, $"{await changed}");
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task Two_savings_at_once_write_one_set_of_notes()
    {
        var (user, version) = await PersonAsync(Api());
        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");

        var saved = await Task.WhenAll(Enumerable.Range(0, 2).Select(_ => StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/accept", new { form = "note", folder = "" }))));

        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], saved.Order());
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(user.GetAsync(user.Url("Pump manual 2.md"))));
    }

    [Fact]
    public async Task A_right_taken_away_between_two_calls_ends_the_job()
    {
        var api = Api();
        var (user, _) = await PersonAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan"));
        var (asked, go) = HoldFirst();
        var id = await StartAsync(user, shared, path: "Plan.pdf", vault: "Shared");
        await asked;

        using (var changed = await alice.SendAsync(HttpMethod.Put, $"/api/vaults/{alice.Vault}/memberships/{membership}/role", new { role = "read" })) Assert.True(changed.IsSuccessStatusCode, $"{changed.StatusCode}");
        go.SetResult();

        Assert.Equal("refused", (await UntilAsync(user, id, "failed"))["reason"]!.GetValue<string>());
        Assert.Single(_provider.Calls);
    }

    [Fact]
    public async Task A_document_of_which_no_page_can_be_read_leaves_no_draft()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Script = (_, _) => Task.FromResult<LlmEvent[]?>([LlmEvent.Done("refusal", 1, 0)]);

        var job = await UntilAsync(user, await StartAsync(user, version, 1, 2), "failed");

        Assert.Equal("unreadable", job["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task What_is_too_long_for_one_note_is_saved_as_a_folder()
    {
        var (user, version) = await PersonAsync(Api());
        var page = string.Concat(Enumerable.Repeat("Some words of a page.\n\n", 7_000));
        _provider.Write = _ => page;
        var id = await StartAsync(user, version);
        var draft = (await UntilAsync(user, id, "done"))["draft"]!;

        var refused = await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/accept", new { form = "note", folder = "" }));
        var saved = await AcceptAsync(user, id, "folder", "");

        Assert.Null(draft["note"]);
        Assert.Equal(["Pump manual", "01 Pump manual", "02 Pump manual (2)"], draft["folder"]!.AsArray().Select(n => n!["name"]!.GetValue<string>()));
        Assert.Equal(HttpStatusCode.BadRequest, refused);
        Assert.Equal("done", saved[^1]["t"]!.GetValue<string>());
    }

    [Fact]
    public async Task Drafts_that_wait_to_be_saved_count_as_well()
    {
        var (user, version) = await PersonAsync(Api());
        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");
        var jobs = app.Database.GetCollection<BsonDocument>("document_jobs");
        // The limit is told by their number alone, so copies of the draft do; they open with a key of their own.
        var services = user.Api.Services.GetRequiredService<DocumentJobs>();
        for (var i = 1; i < 20; i++)
        {
            var copy = DocumentJobs.NewId();
            await services.AddAsync(copy, user.User.Id, user.UserKey, await user.VaultIdAsync(), 1, 6, new DocumentDetails($"{i}.pdf", version, "quick", []), Ct);
            await jobs.UpdateOneAsync(new BsonDocument("_id", copy), new BsonDocument("$set", new BsonDocument("state", "done")), cancellationToken: Ct);
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, await StatusAsync(PostAsync(user, version)));
        Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(user.SendAsync(HttpMethod.Delete, $"/api/ai/documents/{id}")));
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(PostAsync(user, version)));
    }

    [Fact]
    public async Task After_a_restart_a_job_waits_to_be_told_to_go_on()
    {
        var before = Api();
        var (user, version) = await PersonAsync(before);
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        await before.DisposeAsync();
        var after = RestClient.Existing(Api(), user.User, user.UserKey, user.Session, user.Vault);
        var paused = await JobAsync(after, id);
        Assert.Equal(HttpStatusCode.NoContent, await StatusAsync(after.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/resume")));
        await UntilAsync(after, id, "done");

        Assert.Equal("paused", paused["state"]!.GetValue<string>());
        Assert.Equal("restarted", paused["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task One_job_of_a_persons_runs_at_a_time_and_the_same_pdf_twice_is_one_job()
    {
        var (user, version) = await PersonAsync(Api());
        var second = await user.CreateFileAsync("Second.pdf", Pdf("second"));
        var (asked, go) = HoldFirst();

        var ids = await Task.WhenAll(StartAsync(user, version), StartAsync(user, version));
        await asked;
        var others = new[] { await StartAsync(user, version, 1, 2), await StartAsync(user, second, path: "Second.pdf") };
        var waiting = await JobAsync(user, others[1]);
        var calls = _provider.Calls.Count;
        go.SetResult();
        await UntilAsync(user, ids[0], "done");
        foreach (var other in others) await UntilAsync(user, other, "done");

        Assert.Equal(ids[0], ids[1]);
        // Other pages of the same PDF are another job.
        Assert.Equal(3, others.Append(ids[0]).Distinct().Count());
        Assert.Equal("waiting", waiting["state"]!.GetValue<string>());
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task What_can_be_known_before_is_refused_at_the_start()
    {
        var api = Api();
        var (user, version) = await PersonAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        await alice.ShareWithAsync(user, "Shared", MemberRole.Read);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan"));
        var text = await user.CreateFileAsync("data.csv", "a,b\n"u8.ToArray());

        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, version, first: 0)));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, version, last: 7)));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, version, first: 4, last: 3)));
        Assert.Equal(HttpStatusCode.Conflict, await StatusAsync(PostAsync(user, "000000000000")));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(PostAsync(user, version, path: "None.pdf")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, text, path: "data.csv")));
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(PostAsync(user, shared, path: "Plan.pdf", vault: "Shared")));
        // Alice has no provider: said at once, not after a while in the background.
        Assert.Equal(HttpStatusCode.Conflict, await StatusAsync(PostAsync(alice, shared, path: "Plan.pdf")));
        using (var marked = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true })) Assert.True(marked.IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(PostAsync(user, version)));
        _sidecar.FailWith = "encrypted";
        var locked = await user.CreateFileAsync("Locked.pdf", Pdf("locked"));
        using (var marked = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = false })) Assert.True(marked.IsSuccessStatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, locked, path: "Locked.pdf")));
        Assert.Empty(_provider.Calls);
        Assert.Equal(0, await app.Database.GetCollection<BsonDocument>("document_jobs").CountDocumentsAsync(new BsonDocument("user", user.User.Id), cancellationToken: Ct));
    }

    [Fact]
    public async Task More_than_300_pages_are_done_in_parts()
    {
        var (user, version) = await PersonAsync(Api());
        _sidecar.Analysis = _ => Analysis(400);
        var large = await user.CreateFileAsync("Large.pdf", Pdf("large"));

        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(PostAsync(user, large, 1, 301, "Large.pdf")));
        var job = await UntilAsync(user, await StartAsync(user, large, 399, 400, "Large.pdf"), "done");

        Assert.Contains("pages 399–400", job["draft"]!["note"]!["text"]!.GetValue<string>());
    }

    [Fact]
    public async Task Another_person_and_a_vault_that_is_left_or_hidden_find_no_job()
    {
        var api = Api();
        var (user, version) = await PersonAsync(api);
        var other = await RestClient.NewAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan"));
        var own = await StartAsync(user, version);
        var there = await StartAsync(user, shared, path: "Plan.pdf", vault: "Shared");
        await UntilAsync(user, own, "done");
        await UntilAsync(user, there, "done");

        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(other.GetAsync($"/api/ai/documents/{own}")));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(alice.GetAsync($"/api/ai/documents/{there}")));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(other.SendAsync(HttpMethod.Delete, $"/api/ai/documents/{own}")));

        await app.Database.GetCollection<UserDocument>("users").UpdateOneAsync(
            u => u.Id == user.User.Id, Builders<UserDocument>.Update.Set(u => u.DiscreetVaults, DiscreetVaults.SealList(user.User.Id, user.UserKey, [await user.VaultIdAsync()])), cancellationToken: Ct);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(user.GetAsync($"/api/ai/documents/{own}")));
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(user.GetAsync($"/api/ai/documents/{there}")));

        using (var left = await user.SendAsync(HttpMethod.Post, $"/api/memberships/{membership}/leave")) Assert.True(left.IsSuccessStatusCode, $"{left.StatusCode}");
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(user.GetAsync($"/api/ai/documents/{there}")));
    }

    [Fact]
    public async Task Cancelling_stops_the_call_and_leaves_nothing()
    {
        var (user, version) = await PersonAsync(Api());
        var (asked, _) = HoldFirst();
        var id = await StartAsync(user, version);
        await asked;

        var deleted = await StatusAsync(user.SendAsync(HttpMethod.Delete, $"/api/ai/documents/{id}"));

        Assert.Equal(HttpStatusCode.NoContent, deleted);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(user.GetAsync($"/api/ai/documents/{id}")));
        Assert.Single(_provider.Calls);
    }

    [Fact]
    public async Task Jobs_go_with_the_vault()
    {
        var (user, version) = await PersonAsync(Api());
        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");

        await user.Api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>().DeleteVaultsAsync([await user.VaultIdAsync()], (_, _) => Task.CompletedTask, Ct);

        Assert.Equal(0, await app.Database.GetCollection<BsonDocument>("document_jobs").CountDocumentsAsync(new BsonDocument("_id", id), cancellationToken: Ct));
        Assert.Equal(0, await app.Database.GetCollection<BsonDocument>("document_parts").CountDocumentsAsync(new BsonDocument("job", id), cancellationToken: Ct));
    }

    [Fact]
    public async Task A_draft_becomes_a_folder_with_a_note_per_chapter_and_its_pictures()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Write = n => n switch
        {
            1 => "# 1. Safety\nWear gloves.",
            2 => "FIGURE p2-1\n> [!described] A pump\n> It pumps.\n\nFIGURE p9-9",
            5 => "# 2. Use\nSwitch it on.",
            _ => $"Text of page {n}.",
        };
        var id = await StartAsync(user, version);
        var draft = (await UntilAsync(user, id, "done"))["draft"]!;

        var frames = await AcceptAsync(user, id, "folder", "Notes");
        var job = await JobAsync(user, id);

        Assert.Equal(["Pump manual", "01 Safety", "02 Use"], draft["folder"]!.AsArray().Select(n => n!["name"]!.GetValue<string>()));
        Assert.Equal(1, draft["pictures"]!.GetValue<int>());
        Assert.Equal([0, 1, 2, 3, 4], frames.Where(f => f["t"]!.GetValue<string>() == "progress").Select(f => f["done"]!.GetValue<int>()));
        Assert.Equal("done", frames[^1]["t"]!.GetValue<string>());
        Assert.Equal($"/{user.Vault}/Notes/Pump manual/Pump manual.md", frames[^1]["path"]!.GetValue<string>());
        Assert.Equal(0, frames[^1]["missing"]!.GetValue<int>());
        Assert.Equal("saved", job["state"]!.GetValue<string>());
        Assert.Equal($"/{user.Vault}/Notes/Pump manual/Pump manual.md", job["result"]!.GetValue<string>());
        var overview = await NoteAsync(user, "Notes/Pump manual/Pump manual.md");
        Assert.Contains("- [1. Safety](/Notes/Pump%20manual/01%20Safety.md)", overview);
        var safety = await NoteAsync(user, "Notes/Pump manual/01 Safety.md");
        Assert.Contains("![Figure p2-1](/Notes/Pump%20manual/images/Pump%20manual%20p2-1.png)\n\n> [!described] A pump", safety);
        Assert.DoesNotContain("FIGURE", safety);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(user.GetAsync(user.Url("Notes/Pump manual/images/Pump manual p2-1.png", "files"))));
        Assert.Equal((2, 300d), _sidecar.RegionRequests.Select(r => (r.Page, r.Crop.Width)).Single());
    }

    [Fact]
    public async Task A_taken_name_gets_a_number_and_a_draft_is_saved_once()
    {
        var (user, version) = await PersonAsync(Api());
        await user.CreateAsync("Pump manual.md", "Mine.");
        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");

        var saved = await AcceptAsync(user, id, "note", "");

        Assert.Equal($"/{user.Vault}/Pump manual 2.md", saved[^1]["path"]!.GetValue<string>());
        Assert.Equal("Mine.", await NoteAsync(user, "Pump manual.md"));
        Assert.Equal(HttpStatusCode.Conflict, await StatusAsync(user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/accept", new { form = "note", folder = "" })));
    }

    [Fact]
    public async Task Saving_that_stopped_halfway_goes_on_in_the_same_place()
    {
        var (user, version) = await PersonAsync(Api());
        _provider.Write = n => n == 2 ? "FIGURE p2-1" : n % 3 == 1 ? $"# Chapter {n}\nText." : "Text.";
        var id = await StartAsync(user, version);
        await UntilAsync(user, id, "done");
        var region = _sidecar.Region;
        _sidecar.Region = (_, _, _, _, _) => throw new SidecarException(SidecarException.Busy, "busy");

        var stopped = await AcceptAsync(user, id, "folder", "");
        var begun = (await JobAsync(user, id))["draft"]!["begun"]!;
        _sidecar.Region = region;
        await user.CreateAsync("Pump manual/01 Chapter 1.md", "Someone's.");
        var saved = await AcceptAsync(user, id, "note", "Elsewhere");

        Assert.Equal("error", stopped[^1]["t"]!.GetValue<string>());
        Assert.Equal("folder", begun["form"]!.GetValue<string>());
        Assert.Equal($"/{user.Vault}/Pump manual/Pump manual.md", saved[^1]["path"]!.GetValue<string>());
        Assert.Equal("Someone's.", await NoteAsync(user, "Pump manual/01 Chapter 1.md"));
        Assert.Contains("Text.", await NoteAsync(user, "Pump manual/01 Chapter 1 2.md"));
        Assert.Contains("](/Pump%20manual/01%20Chapter%201%202.md)", await NoteAsync(user, "Pump manual/Pump manual.md"));
    }

    [Fact]
    public async Task Saving_needs_the_right_to_write_and_a_folder_of_the_vault()
    {
        var api = Api();
        var (user, _) = await PersonAsync(api);
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Shared", MemberRole.Write);
        var shared = await alice.CreateFileAsync("Plan.pdf", Pdf("plan"));
        var id = await StartAsync(user, shared, path: "Plan.pdf", vault: "Shared");
        await UntilAsync(user, id, "done");
        Task<HttpResponseMessage> Accept(string form, string folder) => user.SendAsync(HttpMethod.Post, $"/api/ai/documents/{id}/accept", new { form, folder });

        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(Accept("note", "../Arbeit")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(Accept("folder", "")));
        Assert.Equal(HttpStatusCode.BadRequest, await StatusAsync(Accept("both", "")));
        using (var changed = await alice.SendAsync(HttpMethod.Put, $"/api/vaults/{alice.Vault}/memberships/{membership}/role", new { role = "read" })) Assert.True(changed.IsSuccessStatusCode, $"{changed.StatusCode}");
        Assert.Equal(HttpStatusCode.Forbidden, await StatusAsync(Accept("note", "")));
    }
}
