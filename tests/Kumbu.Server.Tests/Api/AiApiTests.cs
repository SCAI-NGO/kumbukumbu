// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Kumbu.Server.Ai;
using Kumbu.Server.Providers;
using Kumbu.Server.Sharing;
using Kumbu.Server.Tests.Sharing;
using Kumbu.Server.Vaults;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using MongoDB.Driver;

namespace Kumbu.Server.Tests.Api;

/// <summary>AI actions (AI actions spec, ADR 0178): off unless switched on, the key sealed and write-only, the note's body
/// sent with the vault's glossary, refusals before streaming, the answer as NDJSON frames.</summary>
[Collection("app")]
public sealed class AiApiTests(KumbuAppFactory app) : IAsyncDisposable
{
    private const string Key = "sk-ant-test-key-0042";

    private readonly FakeProvider _provider = new();
    private readonly List<WebApplicationFactory<Program>> _apis = [];

    public async ValueTask DisposeAsync()
    {
        foreach (var api in _apis) await api.DisposeAsync();
    }

    /// <summary>A provider with Anthropic's models that knows one key and answers with the system text's first line.</summary>
    private sealed class FakeProvider : ILlmProvider
    {
        private readonly AnthropicProvider _real = new();

        public List<LlmCall> Calls { get; } = [];

        /// <summary>What to stream instead of the fixed answer.</summary>
        public Func<CancellationToken, IAsyncEnumerable<LlmEvent>>? Script { get; set; }

        public string Id => _real.Id;

        public string Name => _real.Name;

        public string KeyUrl => _real.KeyUrl;

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(key == Key ? KeyCheck.Good : KeyCheck.Refused);

        /// <summary>What happens during the next listing, once.</summary>
        public Func<Task>? Listing { get; set; }

        public async Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct)
        {
            if (Listing is { } meanwhile)
            {
                Listing = null;
                await meanwhile();
            }

            return key == Key ? ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5", "claude-experimental"] : throw new LlmUnavailableException(refused: true);
        }

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            lock (Calls) Calls.Add(call);
            await Task.Yield();
            if (Script is { } script)
            {
                await foreach (var e in script(ct)) yield return e;
                yield break;
            }

            yield return LlmEvent.Thinking(12);
            yield return LlmEvent.Thinking(40);
            yield return LlmEvent.Delta("Fixed ");
            yield return LlmEvent.Delta("text.");
            yield return LlmEvent.Done("end_turn", 10, 3);
        }
    }

    private static readonly string SealingKeyText = Convert.ToBase64String(Enumerable.Repeat((byte)9, 32).ToArray());

    private WebApplicationFactory<Program> Api(bool enabled = true, bool adultMode = true, bool sealing = false)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            if (sealing) b.UseSetting("Kumbu:Providers:SealingKey", SealingKeyText);
            b.UseSetting("Kumbu:AiActions:Enabled", enabled ? "true" : "false");
            b.UseSetting("Kumbu:AiActions:AdultMode", adultMode ? "true" : "false");
            b.ConfigureServices(services => services.RemoveAll<ILlmProvider>().AddSingleton<ILlmProvider>(_provider));
        });
        _apis.Add(api);
        return api;
    }

    private static Task<HttpResponseMessage> SaveKeyAsync(RestClient user, string key) => user.SendAsync(HttpMethod.Put, "/api/ai/keys/anthropic", new { key });

    private static async Task<string> WriteAsync(RestClient user, string path, string content)
    {
        using var put = await user.SendAsync(HttpMethod.Put, $"/api/notes/{user.Vault}/{path}", new { content });
        Assert.True(put.IsSuccessStatusCode, $"{put.StatusCode}");
        return (await RestClient.JsonAsync(await user.GetAsync($"/api/notes/{user.Vault}/{path}")))["version"]!.GetValue<string>();
    }

    private static Task<HttpResponseMessage> RunAsync(RestClient user, string path, string version, string action = "proofread", string level = "quick", string? target = null) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = user.Vault, path, version, action, level, target });

    private static async Task<List<JsonNode>> FramesAsync(HttpResponseMessage response) =>
        [.. (await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)).Split('\n', StringSplitOptions.RemoveEmptyEntries).Select(l => JsonNode.Parse(l)!)];

    [Fact]
    public async Task Off_by_default_nothing_of_it_exists()
    {
        var user = await RestClient.NewAsync(Api(enabled: false));

        using var info = await user.GetAsync("/api/ai");

        Assert.Equal(HttpStatusCode.NotFound, info.StatusCode);
    }

    [Fact]
    public async Task A_key_is_checked_sealed_and_shown_only_by_its_last_four_characters()
    {
        var user = await RestClient.NewAsync(Api());

        using var refused = await SaveKeyAsync(user, "sk-ant-wrong-key");
        using var malformed = await SaveKeyAsync(user, "with space");
        using var saved = await SaveKeyAsync(user, Key);
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        var raw = await user.GetAsync("/api/ai");

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal("0042", info["connected"]![0]!["last4"]!.GetValue<string>());
        Assert.DoesNotContain(Key, await raw.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal("anthropic/claude-haiku-5-5", info["resolved"]!["quick"]!["model"]!.GetValue<string>());
        // Only the curated models: claude-experimental, which the registry doesn't know, is left out.
        Assert.Equal(["anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-5", "anthropic/claude-opus-5-5"],
            info["models"]!.AsArray().Select(m => m!["id"]!.GetValue<string>()));

        using var removed = await user.SendAsync(HttpMethod.Delete, "/api/ai/keys/anthropic");
        var after = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Empty(after["connected"]!.AsArray());
        Assert.Equal(LevelResolver.NoUpstream, after["resolved"]!["quick"]!["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_run_streams_frames_from_the_body_and_the_glossary_and_remembers_the_level()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Glossary.md", "| Term | What it is |\n|---|---|\n| Kumbu² | note-taking app |\n");
        await WriteAsync(user, "Names.md", "---\nglossary: true\n---\n- Ines Varga: coordinator\n");
        var version = await WriteAsync(user, "Dictated.md", "---\ntags: [x]\n---\nkumbu square is grate\n");

        using var run = await RunAsync(user, "Dictated.md", version, level: "thorough");
        var frames = await FramesAsync(run);

        Assert.Equal(HttpStatusCode.OK, run.StatusCode);
        // Reasoning reaches the browser at once, then at most once a second.
        Assert.Equal(["start", "thinking", "text", "text", "done"], frames.Select(f => f["t"]!.GetValue<string>()));
        Assert.Equal(12, frames[1]["n"]!.GetValue<long>());
        Assert.Equal(("Claude Opus 5.5", "high", "replace"), (frames[0]["model"]!.GetValue<string>(), frames[0]["effort"]!.GetValue<string>(), frames[0]["mode"]!.GetValue<string>()));
        Assert.Equal("Anthropic · Claude", frames[0]["upstream"]!.GetValue<string>());
        var call = Assert.Single(_provider.Calls);
        Assert.Equal("claude-opus-5-5", call.Model);
        Assert.Matches("^<(note-[0-9a-f]{16})>\nkumbu square is grate\n\n</\\1>$", call.User);
        Assert.Contains($"inside <{call.User[1..22]}>", call.System);
        Assert.Contains("- Kumbu² (note-taking app)", call.System);
        Assert.Contains("- Ines Varga (coordinator)", call.System);
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Equal("thorough", info["remembered"]!["proofread"]!.GetValue<string>());
        await WriteAsync(user, "Empty.md", "---\nglossary: true\n---\nNothing here.\n");
        var sources = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/glossary?vault={user.Vault}"));
        Assert.Equal(["/" + user.Vault + "/Empty.md", "/" + user.Vault + "/Glossary.md", "/" + user.Vault + "/Names.md"], sources.AsArray().Select(x => x!["path"]!.GetValue<string>()));
        Assert.NotNull(sources[0]!["problem"]);
        Assert.Equal(1, sources[1]!["count"]!.GetValue<int>());
        Assert.Equal(["Kumbu²", "note-taking app"], sources[1]!["rows"]![0]!.AsArray().Select(c => c!.GetValue<string>()));
    }

    private static Task<HttpResponseMessage> RunOnAsync(RestClient user, string path, string version, int from, int to, string action = "proofread", object? prompt = null) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = user.Vault, path, version, action, level = "quick", target = action == "translate" ? "English" : null, prompt, selection = new { from, to } });

    [Fact]
    public async Task On_a_selection_only_that_range_of_the_stored_note_goes_out_and_the_result_replaces_it()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        const string content = "---\ntags: [secret-tag]\n---\nBefore \U0001F41D.\n\nteh middle\n\nAfter.\n";
        var version = await WriteAsync(user, "Note.md", content);
        var from = content.IndexOf("teh", StringComparison.Ordinal);
        var to = from + "teh middle".Length;

        using var run = await RunOnAsync(user, "Note.md", version, from, to);
        var frames = await FramesAsync(run);
        using var summary = await RunOnAsync(user, "Note.md", version, from, to, "summary");
        using var translate = await RunOnAsync(user, "Note.md", version, from, to, "translate");
        using var asNew = await RunOnAsync(user, "Note.md", version, from, to, "prompt", new { text = "Make minutes.", mode = "new" });
        using var show = await RunOnAsync(user, "Note.md", version, from, to, "prompt", new { text = "Make minutes.", mode = "show" });

        Assert.Equal("replace", frames[0]["mode"]!.GetValue<string>());
        Assert.Matches("^<(note-[0-9a-f]{16})>\nteh middle\n</\\1>$", _provider.Calls[0].User);
        Assert.All(_provider.Calls, c =>
        {
            Assert.Contains(Kumbu.Core.Ai.ActionPrompts.PassageLine, c.System);
            Assert.All(["Before", "After", "secret-tag"], outside => Assert.DoesNotContain(outside, c.System + c.User));
        });
        Assert.Equal("replace", (await FramesAsync(summary))[0]["mode"]!.GetValue<string>());
        Assert.Equal("replace", (await FramesAsync(translate))[0]["mode"]!.GetValue<string>());
        Assert.Equal("replace", (await FramesAsync(asNew))[0]["mode"]!.GetValue<string>());
        Assert.Equal("show", (await FramesAsync(show))[0]["mode"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_selection_outside_the_body_blank_or_of_a_note_changed_or_Not_for_AI_never_goes_out()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        const string content = "---\na: b\n---\nText.\n\n\nMore.\n";
        var version = await WriteAsync(user, "Note.md", content);

        foreach (var (from, to) in new[] { (0, 18), (12, 18), (13, content.Length + 1), (-1, 18), (18, 13), (13, 13), (18, 21) })
        {
            using var refused = await RunOnAsync(user, "Note.md", version, from, to);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        using var changed = await RunOnAsync(user, "Note.md", "not-the-version", 13, 18);
        Assert.Equal(HttpStatusCode.Conflict, changed.StatusCode);
        using (var marked = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true })) Assert.True(marked.IsSuccessStatusCode);
        using var notForAi = await RunOnAsync(user, "Note.md", version, 13, 18);
        Assert.Equal(HttpStatusCode.Forbidden, notForAi.StatusCode);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task Translate_records_its_target_most_recent_first()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Translations.md", "| Term | English |\n|---|---|\n| Zeitwarp | Timewarp |\n");
        var version = await WriteAsync(user, "Treffen.md", "Zeitwarp am Montag.");

        using (var first = await RunAsync(user, "Treffen.md", version, "translate", "balanced", "Wiener Dialekt")) await FramesAsync(first);
        using (var second = await RunAsync(user, "Treffen.md", version, "translate", "balanced", "en")) await FramesAsync(second);

        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Equal(["en", "Wiener Dialekt"], info["targets"]!.AsArray().Select(t => t!.GetValue<string>()));
        Assert.Contains("- \"Zeitwarp\": English → \"Timewarp\"", _provider.Calls[^1].System);
    }

    [Fact]
    public async Task Runs_are_refused_before_streaming_without_a_key_on_a_changed_note_and_in_a_vault_not_for_ai()
    {
        var user = await RestClient.NewAsync(Api());
        var version = await WriteAsync(user, "Note.md", "Text.");

        using var noKey = await RunAsync(user, "Note.md", version);
        using (await SaveKeyAsync(user, Key)) { }
        using var stale = await RunAsync(user, "Note.md", "not-the-version");
        using var unknown = await RunAsync(user, "Note.md", version, "delete-everything");
        using var noTarget = await RunAsync(user, "Note.md", version, "translate");
        using (var marked = await user.SendAsync(HttpMethod.Put, $"/api/vaults/{user.Vault}/not-for-ai", new { notForAi = true })) Assert.True(marked.IsSuccessStatusCode);
        using var notForAi = await RunAsync(user, "Note.md", version);

        Assert.Equal(HttpStatusCode.Conflict, noKey.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, noTarget.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, notForAi.StatusCode);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task A_vault_glossary_too_long_for_the_system_text_loses_its_last_terms()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        var rows = string.Concat(Enumerable.Range(0, 300).Select(i => $"| {i:D3}{new string('t', 95)} | {new string('n', 200)} |\n"));
        await WriteAsync(user, "Glossary.md", "| Term | What it is |\n|---|---|\n" + rows);
        var version = await WriteAsync(user, "Note.md", "Text.");

        using (var run = await RunAsync(user, "Note.md", version))
        {
            Assert.Equal(HttpStatusCode.OK, run.StatusCode);
            await FramesAsync(run);
        }

        var call = Assert.Single(_provider.Calls);
        Assert.InRange(call.System.Length, AiApi.MaxSystem - 400, AiApi.MaxSystem);
        Assert.Contains("- 000" + new string('t', 95), call.System);
        Assert.DoesNotContain("- 299" + new string('t', 95), call.System);
    }

    [Fact]
    public async Task A_personal_glossary_too_long_for_the_system_text_is_refused_before_the_call()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        var terms = Enumerable.Range(0, 300).Select(i => new { term = $"{i:D3}{new string('t', 95)}", note = new string('n', 200) }).ToArray();
        using (var saved = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { glossary = terms })) Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        var version = await WriteAsync(user, "Note.md", "Text.");

        using var run = await RunAsync(user, "Note.md", version);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, run.StatusCode);
        Assert.Equal(AiApi.TooLongSystemSentence, (await RestClient.JsonAsync(run))["error"]!.GetValue<string>());
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task Pins_take_model_ids_and_efforts_the_model_takes_and_a_level_left_out_is_Auto()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }

        using var malformed = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { pins = new { quick = new { model = "x", effort = "low" } } });
        using var effort = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { pins = new { quick = new { model = "anthropic/claude-haiku-5-5", effort = "max" } } });
        using var order = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { upstreams = new[] { new { id = "elsewhere", on = true } } });
        using var uncurated = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { pins = new { quick = new { model = "anthropic/claude-experimental", effort = (string?)null } } });
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new
        {
            pins = new { quick = new { model = "anthropic/claude-opus-5-5", effort = (string?)null } },
            glossary = new[] { new { term = "Tidesson", note = "studio" } },
        });
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        var version = await WriteAsync(user, "Note.md", "Text.");
        using (var run = await RunAsync(user, "Note.md", version)) await FramesAsync(run);

        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, effort.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, order.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, uncurated.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal(("anthropic/claude-opus-5-5", true), (info["resolved"]!["quick"]!["model"]!.GetValue<string>(), info["resolved"]!["quick"]!["pinned"]!.GetValue<bool>()));
        Assert.Equal("anthropic/claude-sonnet-5-5", info["resolved"]!["balanced"]!["model"]!.GetValue<string>());
        Assert.Equal("Tidesson", info["glossary"]![0]!["term"]!.GetValue<string>());
        var call = Assert.Single(_provider.Calls);
        // No effort pinned: the model's default for the level.
        Assert.Equal(("claude-opus-5-5", "low"), (call.Model, call.Effort));
    }

    [Fact]
    public async Task A_vault_overrides_the_levels_for_its_caller_and_an_adult_vault_keeps_restricted_makers_out()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        var version = await WriteAsync(user, "Story.md", "Text.");

        using var overridden = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new
        {
            overrides = new { quick = new { pin = new { model = "anthropic/claude-opus-5-5", effort = "low" } } },
        });
        var vault = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}"));
        using (var run = await RunAsync(user, "Story.md", version)) await FramesAsync(run);
        using var marked = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { adult = true });
        var adult = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}"));
        using var refused = await RunAsync(user, "Story.md", version);

        Assert.Equal(HttpStatusCode.NoContent, overridden.StatusCode);
        Assert.Equal(("anthropic/claude-opus-5-5", true), (vault["resolved"]!["quick"]!["model"]!.GetValue<string>(), vault["canMarkAdult"]!.GetValue<bool>()));
        Assert.Equal(("claude-opus-5-5", "low"), (_provider.Calls[0].Model, _provider.Calls[0].Effort));
        Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        Assert.True(adult["adult"]!.GetValue<bool>());
        Assert.Equal(LevelResolver.NoModel, adult["resolved"]!["quick"]!["reason"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Single(_provider.Calls);
    }

    [Fact]
    public async Task An_adult_vault_lists_as_adult_for_its_owner_and_for_a_member()
    {
        var api = Api();
        var owner = await RestClient.NewAsync(api, "Work");
        var member = await RestClient.NewAsync(api, "Own");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);
        static async Task<bool?> ListedAdultAsync(RestClient user, string vault) =>
            (await RestClient.JsonAsync(await user.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == vault)!["adult"]?.GetValue<bool>();

        var before = (await ListedAdultAsync(owner, "Work"), await ListedAdultAsync(member, "Team"));
        using var marked = await owner.SendAsync(HttpMethod.Put, "/api/ai/vaults/Work", new { adult = true });
        var after = (await ListedAdultAsync(owner, "Work"), await ListedAdultAsync(member, "Team"));

        Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        Assert.Equal((false, false), before);
        Assert.Equal((true, true), after);
    }

    [Fact]
    public async Task With_adult_mode_off_no_vault_can_be_marked_adult()
    {
        var user = await RestClient.NewAsync(Api(adultMode: false));

        using var marked = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { adult = true });
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

        Assert.Equal(HttpStatusCode.Forbidden, marked.StatusCode);
        Assert.False(info["adultMode"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_server_key_serves_everyone_and_a_type_without_own_keys_is_not_offered()
    {
        var api = Api(sealing: true);
        var providers = api.Services.GetRequiredService<ProviderStore>();
        const string seeded = "c_seed_anthropic";
        await providers.ReadAsync(TestContext.Current.CancellationToken);
        try
        {
            await providers.SetKeyAsync(seeded, null, Key, TestContext.Current.CancellationToken);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm].Serves = "all", TestContext.Current.CancellationToken);
            var shared = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await WriteAsync(shared, "Note.md", "Text.");

            var info = await RestClient.JsonAsync(await shared.GetAsync("/api/ai"));
            using var run = await RunAsync(shared, "Note.md", version);
            var frames = await FramesAsync(run);

            Assert.True(info["upstreams"]![0]!["shared"]!.GetValue<bool>());
            var connected = Assert.Single(info["connected"]!.AsArray())!;
            Assert.Null(connected["last4"]);
            Assert.Equal("done", frames[^1]["t"]!.GetValue<string>());
            Assert.DoesNotContain(Key, info.ToJsonString());

            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument { Serves = "off", Own = false }, TestContext.Current.CancellationToken);
            var off = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            using var saved = await SaveKeyAsync(off, Key);
            var offInfo = await RestClient.JsonAsync(await off.GetAsync("/api/ai"));

            Assert.Equal(HttpStatusCode.NotFound, saved.StatusCode);
            Assert.Equal("This server doesn't let people add their own key for 'anthropic'.", (await RestClient.JsonAsync(saved))["error"]!.GetValue<string>());
            Assert.Empty(offInfo["upstreams"]!.AsArray());
        }
        finally
        {
            await providers.SetKeyAsync(seeded, null, null, TestContext.Current.CancellationToken);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument(), TestContext.Current.CancellationToken);
        }
    }

    /// <summary>A server key serving everyone for the length of <paramref name="test"/>, as the seeded Anthropic connection.</summary>
    private static async Task WithServerKeyAsync(WebApplicationFactory<Program> api, Func<ProviderStore, ProviderUsage, Task> test)
    {
        var ct = TestContext.Current.CancellationToken;
        var providers = api.Services.GetRequiredService<ProviderStore>();
        const string seeded = "c_seed_anthropic";
        await providers.ReadAsync(ct);
        try
        {
            await providers.SetKeyAsync(seeded, null, Key, ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm].Serves = "all", ct);
            await test(providers, api.Services.GetRequiredService<ProviderUsage>());
        }
        finally
        {
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (null, null), ct);
            await providers.SetKeyAsync(seeded, null, null, ct);
            await providers.ChangeAsync(seeded, c => c.Rows[Capabilities.Llm] = new RowDocument(), ct);
        }
    }

    private static async Task<Kumbu.Server.Accounts.User> UserOfAsync(WebApplicationFactory<Program> api, RestClient who) =>
        (await api.Services.GetRequiredService<IMongoDatabase>().GetCollection<Kumbu.Server.Accounts.UserDocument>("users")
            .Find(u => u.Username == who.Username).SingleAsync(TestContext.Current.CancellationToken)).ToUser();

    [Fact]
    public async Task The_ai_view_shows_the_budget_on_a_server_key()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (providers, usage) =>
        {
            var ct = TestContext.Current.CancellationToken;
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget, c.MaxGroup) = (500, 9000, "medium"), ct);
            var user = await RestClient.NewAsync(api);
            await usage.AddAsync((await UserOfAsync(api, user)).Id, Capabilities.Llm, 40, ct);

            var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

            var budget = info["budget"]!;
            Assert.Equal(40, budget["used"]!.GetValue<long>());
            Assert.Equal(500, budget["allowed"]!.GetValue<long>());
            Assert.Equal(9000, budget["poolAllowed"]!.GetValue<long>());
            Assert.Equal("medium", info["maxGroup"]!.GetValue<string>());
        });

        // Without a server key nothing is charged, so there is no budget to show.
        var own = await RestClient.NewAsync(Api(sealing: true));
        var ownInfo = await RestClient.JsonAsync(await own.GetAsync("/api/ai"));
        Assert.Null(ownInfo["budget"]);
    }

    [Fact]
    public async Task The_ai_view_never_shows_last4_of_a_server_key()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, _) =>
        {
            var user = await RestClient.NewAsync(api);

            var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

            Assert.True(info["upstreams"]![0]!["shared"]!.GetValue<bool>());
            Assert.Null(Assert.Single(info["connected"]!.AsArray())!["last4"]);
            Assert.DoesNotContain(Key[^4..], info.ToJsonString());
        });
    }

    [Fact]
    public async Task The_ai_view_shows_no_last4_of_an_own_key_the_type_no_longer_allows()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (providers, _) =>
        {
            var ct = TestContext.Current.CancellationToken;
            await providers.ChangeAsync("c_seed_anthropic", c => c.Rows[Capabilities.Llm].Own = true, ct);
            var user = await RestClient.NewAsync(api);
            using (await SaveKeyAsync(user, Key)) { }
            var allowed = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

            await providers.ChangeAsync("c_seed_anthropic", c => c.Rows[Capabilities.Llm].Own = false, ct);
            var refused = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

            Assert.Equal("0042", Assert.Single(allowed["connected"]!.AsArray())!["last4"]!.GetValue<string>());
            Assert.Null(Assert.Single(refused["connected"]!.AsArray())!["last4"]);
            Assert.DoesNotContain(Key[^4..], refused.ToJsonString());
        });
    }

    [Fact]
    public async Task The_ai_view_shows_no_budget_to_a_person_served_only_by_an_endpoint()
    {
        var api = Api(sealing: true);
        var ct = TestContext.Current.CancellationToken;
        var providers = api.Services.GetRequiredService<ProviderStore>();
        await providers.ReadAsync(ct);
        var closed = System.Net.Sockets.TcpListener.Create(0);
        closed.Start();
        var number = ((IPEndPoint)closed.LocalEndpoint).Port;
        closed.Stop();
        var ollama = await providers.AddAsync("ollama", "Ollama at home", $"http://127.0.0.1:{number}", ct);
        try
        {
            await providers.ChangeAsync(ollama.Id, c => c.Rows[Capabilities.Llm].Serves = "all", ct);
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (500, 9000), ct);
            var user = await RestClient.NewAsync(api);

            var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

            Assert.Contains(info["upstreams"]!.AsArray(), u => u!["shared"]!.GetValue<bool>());
            Assert.Null(info["budget"]);
        }
        finally
        {
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (null, null), ct);
            await providers.RemoveAsync(ollama.Id, ct);
        }
    }

    [Fact]
    public async Task A_run_on_a_server_key_is_charged_its_tokens()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, usage) =>
        {
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);
            var before = await usage.ViewAsync(me, Capabilities.Llm, TestContext.Current.CancellationToken);

            using var run = await RunAsync(user, "Note.md", version);
            var frames = await FramesAsync(run);

            var after = await usage.ViewAsync(me, Capabilities.Llm, TestContext.Current.CancellationToken);
            Assert.Equal("done", frames[^1]["t"]!.GetValue<string>());
            Assert.Equal(13, after.Used);
            Assert.Equal(before.PoolUsed + 13, after.PoolUsed);
        });
    }

    private static long Quarter(long chars) => (chars + 3) / 4;

    /// <summary>The month's use of <paramref name="me"/> once it is above 0: a run's charge comes after its response has ended.</summary>
    private static async Task<long> ChargedAsync(ProviderUsage usage, Kumbu.Server.Accounts.User me)
    {
        for (var i = 0; i < 200; i++)
        {
            if ((await usage.ViewAsync(me, Capabilities.Llm, TestContext.Current.CancellationToken)).Used is > 0 and var used) return used;
            await Task.Delay(50, TestContext.Current.CancellationToken);
        }

        return 0;
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_run_stopped_mid_stream_on_a_server_key_is_charged_what_it_used(bool inputReported)
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, usage) =>
        {
            var streaming = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _provider.Script = ct => StopAfterText(inputReported, streaming, ct);
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);
            using var stop = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);

            var run = RunStoppableAsync(user, "Note.md", version, stop.Token);
            await streaming.Task.WaitAsync(TestContext.Current.CancellationToken);
            await stop.CancelAsync();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => run);

            var call = Assert.Single(_provider.Calls);
            var input = inputReported ? 500 : Quarter(call.System.Length + call.User.Length);
            Assert.Equal(input + Quarter("Partial answer".Length + 40), await ChargedAsync(usage, me));
        });
    }

    private static Task<HttpResponseMessage> RunStoppableAsync(RestClient user, string path, string version, CancellationToken stop) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = user.Vault, path, version, action = "proofread", level = "quick" }, cancel: stop);

    private static async IAsyncEnumerable<LlmEvent> StopAfterText(bool inputReported, TaskCompletionSource streaming, [EnumeratorCancellation] CancellationToken ct)
    {
        if (inputReported) yield return LlmEvent.Usage(500);
        yield return LlmEvent.Thinking(40);
        yield return LlmEvent.Delta("Partial answer");
        streaming.SetResult();
        await Task.Delay(Timeout.Infinite, ct);
    }

    [Theory]
    [InlineData("failed")]
    [InlineData("unreported")]
    public async Task A_run_on_a_server_key_without_the_providers_count_is_charged_an_estimate(string end)
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, usage) =>
        {
            _provider.Script = _ => Ending(end);
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);

            using var run = await RunAsync(user, "Note.md", version);
            var frames = await FramesAsync(run);

            var call = Assert.Single(_provider.Calls);
            Assert.Equal(end == "failed" ? "error" : "done", frames[^1]["t"]!.GetValue<string>());
            Assert.Equal(Quarter(call.System.Length + call.User.Length) + Quarter("Partial answer".Length), await ChargedAsync(usage, me));
        });
    }

    private static async IAsyncEnumerable<LlmEvent> Ending(string end)
    {
        await Task.Yield();
        yield return LlmEvent.Delta("Partial answer");
        yield return end == "failed" ? LlmEvent.Failed(LlmErrors.Timeout) : LlmEvent.Done("end_turn", 0, 0);
    }

    [Fact]
    public async Task A_run_the_provider_refuses_before_answering_is_not_charged()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, usage) =>
        {
            _provider.Script = _ => Refused();
            var user = await (await RestClient.NewAsync(api)).ToldAsync("anthropic");
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);

            using var run = await RunAsync(user, "Note.md", version);
            var frames = await FramesAsync(run);

            Assert.Equal("error", frames[^1]["t"]!.GetValue<string>());
            Assert.Equal(0, (await usage.ViewAsync(me, Capabilities.Llm, TestContext.Current.CancellationToken)).Used);
        });
    }

    private static async IAsyncEnumerable<LlmEvent> Refused()
    {
        await Task.Yield();
        yield return LlmEvent.Failed(LlmErrors.Rate);
    }

    [Fact]
    public async Task A_run_on_a_server_key_waits_until_she_was_told_of_the_provider()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (_, _) =>
        {
            var user = await RestClient.NewAsync(api);
            var version = await WriteAsync(user, "Note.md", "Text.");

            using var untold = await RunAsync(user, "Note.md", version);
            var refusal = await RestClient.JsonAsync(untold);
            Assert.Empty(_provider.Calls);
            await user.ToldAsync("anthropic");
            using var told = await RunAsync(user, "Note.md", version);

            Assert.Equal(HttpStatusCode.Conflict, untold.StatusCode);
            Assert.Equal(("ai-provider-untold", "anthropic"), (refusal["code"]!.GetValue<string>(), refusal["type"]!.GetValue<string>()));
            Assert.Equal("Text would go to Anthropic for the first time: Kumbu² asks you in the web app before that.", refusal["error"]!.GetValue<string>());
            Assert.Equal(HttpStatusCode.OK, told.StatusCode);
            Assert.Single(_provider.Calls);
        });
    }

    [Fact]
    public async Task A_run_on_an_own_key_is_never_charged()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (providers, usage) =>
        {
            // A server key serves everyone and she has her own for the same type: her own wins, nothing is counted.
            await providers.ChangeAsync("c_seed_anthropic", c => c.Rows[Capabilities.Llm].Own = true, TestContext.Current.CancellationToken);
            await providers.SetCapabilityAsync(Capabilities.Llm, c => c.PersonBudget = 0, TestContext.Current.CancellationToken);
            var user = await RestClient.NewAsync(api);
            using (await SaveKeyAsync(user, Key)) { }
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);

            using var run = await RunAsync(user, "Note.md", version);
            var frames = await FramesAsync(run);

            Assert.Equal(HttpStatusCode.OK, run.StatusCode);
            Assert.Equal("done", frames[^1]["t"]!.GetValue<string>());
            Assert.Equal(0, (await usage.ViewAsync(me, Capabilities.Llm, TestContext.Current.CancellationToken)).Used);
        });
    }

    [Fact]
    public async Task A_run_on_the_admins_endpoint_is_neither_checked_nor_charged()
    {
        var api = Api(sealing: true);
        var ct = TestContext.Current.CancellationToken;
        var providers = api.Services.GetRequiredService<ProviderStore>();
        await providers.ReadAsync(ct);
        var port = System.Net.Sockets.TcpListener.Create(0);
        port.Start();
        var number = ((IPEndPoint)port.LocalEndpoint).Port;
        port.Stop();
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{number}/");
        listener.Start();
        var serving = Task.Run(async () =>
        {
            while (listener.IsListening)
            {
                var context = await listener.GetContextAsync();
                var models = context.Request.Url!.AbsolutePath.EndsWith("/models", StringComparison.Ordinal);
                var text = models
                    ? """{"data":[{"id":"llama3"}]}"""
                    : "data: {\"choices\":[{\"delta\":{\"content\":\"Fixed.\"}}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":10,\"completion_tokens\":3}}\n\ndata: [DONE]\n\n";
                context.Response.ContentType = models ? "application/json" : "text/event-stream";
                await context.Response.OutputStream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(text), ct);
                context.Response.Close();
            }
        }, ct);
        var ollama = await providers.AddAsync("ollama", "Ollama at home", $"http://127.0.0.1:{number}", ct);
        try
        {
            await providers.ChangeAsync(ollama.Id, c => c.Rows[Capabilities.Llm].Serves = "all", ct);
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (0, 0), ct);
            var user = await RestClient.NewAsync(api);
            using var pin = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { pins = new { quick = new { model = $"ollama:{ollama.Id}/llama3", effort = (string?)null } } });
            var version = await WriteAsync(user, "Note.md", "Text.");
            var me = await UserOfAsync(api, user);

            using var run = await RunAsync(user, "Note.md", version);
            var frames = await FramesAsync(run);

            Assert.Equal(HttpStatusCode.NoContent, pin.StatusCode);
            Assert.Equal(HttpStatusCode.OK, run.StatusCode);
            Assert.Equal("done", frames[^1]["t"]!.GetValue<string>());
            Assert.Equal(0, (await api.Services.GetRequiredService<ProviderUsage>().ViewAsync(me, Capabilities.Llm, ct)).Used);
        }
        finally
        {
            await providers.SetCapabilityAsync(Capabilities.Llm, c => (c.PersonBudget, c.PoolBudget) = (null, null), ct);
            await providers.RemoveAsync(ollama.Id, ct);
            listener.Stop();
            await serving.ContinueWith(_ => { }, CancellationToken.None);
        }
    }

    [Fact]
    public async Task A_run_past_the_budget_gets_429_ai_budget()
    {
        var api = Api(sealing: true);
        await WithServerKeyAsync(api, async (providers, usage) =>
        {
            var ct = TestContext.Current.CancellationToken;
            await providers.SetCapabilityAsync(Capabilities.Llm, c => c.PersonBudget = 20, ct);
            var user = await RestClient.NewAsync(api);
            var version = await WriteAsync(user, "Note.md", "Text.");
            await usage.AddAsync((await UserOfAsync(api, user)).Id, Capabilities.Llm, 20, ct);

            using var run = await RunAsync(user, "Note.md", version);
            var body = await RestClient.JsonAsync(run);

            Assert.Equal(HttpStatusCode.TooManyRequests, run.StatusCode);
            Assert.Equal("ai-budget", body["code"]!.GetValue<string>());
            // The renewal is always the 1st of a month; the test doesn't read the clock, so a month boundary can't split it from the server's.
            Assert.Matches(
                @"^Your AI budget on this server is used up until 1 (January|February|March|April|May|June|July|August|September|October|November|December)\. You can add your own key in Settings › Services\.$",
                body["error"]!.GetValue<string>());
            Assert.Empty(_provider.Calls);
        });
    }

    [Fact]
    public async Task Re_encrypting_seals_the_state_again()
    {
        var ct = TestContext.Current.CancellationToken;
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }

        using (var reencrypted = await user.SendAsync(HttpMethod.Post, "/api/account/reencrypt", new { password = RestClient.Password }))
        {
            Assert.Equal(HttpStatusCode.OK, reencrypted.StatusCode);
        }

        var newKey = (await user.Api.Services.GetRequiredService<Kumbu.Server.Accounts.Sessions>().ResolveAsync(user.Session, ct, touch: false))!.Value.UserKey;
        var stored = await user.Api.Services.GetRequiredService<IMongoDatabase>().GetCollection<Kumbu.Server.Accounts.UserDocument>("users")
            .Find(u => u.Id == user.User.Id).Project(u => u.AiState).FirstAsync(ct);
        Assert.Null(AiStore.Open(user.User.Id, user.UserKey, stored, out _));
        Assert.Equal(Key, AiStore.Open(user.User.Id, newKey, stored, out _)!.Keys["anthropic"]);
    }

    [Fact]
    public async Task Glossaries_and_saved_prompts_marked_Not_for_AI_never_reach_the_model()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Glossary.md", "| Term | What it is |\n|---|---|\n| Kumbu² | note-taking app |\n");
        await WriteAsync(user, "Secret names.md", "---\nglossary: true\n---\n- Ines Varga: coordinator\n");
        await WriteAsync(user, "Prompts/Private.md", "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nKeep this prompt to myself.\n");
        var version = await WriteAsync(user, "Dictated.md", "kumbu square is grate");
        foreach (var marked in new[] { "Secret names.md", "Prompts/Private.md" })
        {
            using var set = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/{marked}", notForAi = true });
            Assert.True(set.IsSuccessStatusCode);
        }

        using (var run = await RunAsync(user, "Dictated.md", version)) await FramesAsync(run);
        using var prompt = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Dictated.md", version, action = "prompt", level = "quick", prompt = new { path = $"/{user.Vault}/Prompts/Private.md" },
        });
        var sources = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/glossary?vault={user.Vault}"));
        var prompts = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/prompts?vault={user.Vault}"));

        var call = Assert.Single(_provider.Calls);
        Assert.Contains("- Kumbu² (note-taking app)", call.System);
        Assert.DoesNotContain("Ines Varga", call.System);
        Assert.Equal(HttpStatusCode.Forbidden, prompt.StatusCode);
        var secret = sources.AsArray().Single(x => x!["path"]!.GetValue<string>() == $"/{user.Vault}/Secret names.md")!;
        Assert.Equal((0, AiApi.NotForAiSourceSentence), (secret["count"]!.GetValue<int>(), secret["problem"]!.GetValue<string>()));
        Assert.Empty(secret["rows"]!.AsArray());
        Assert.Equal(AiApi.NotForAiPromptSentence, prompts.AsArray().Single()!["problem"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_saved_prompt_in_a_vault_marked_Not_for_AI_is_listed_as_unusable_and_never_runs()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        using (var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Privat" })) Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var privat = RestClient.Existing(user.Api, user.User, user.UserKey, user.Session, "Privat");
        await WriteAsync(privat, "Prompts/Diary.md", "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nKeep this prompt to myself.\n");
        using (var marked = await user.SendAsync(HttpMethod.Put, "/api/vaults/Privat/not-for-ai", new { notForAi = true })) Assert.True(marked.IsSuccessStatusCode);
        var version = await WriteAsync(user, "Note.md", "Text.");

        using var run = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Note.md", version, action = "prompt", level = "quick", prompt = new { path = "/Privat/Prompts/Diary.md" },
        });
        var prompts = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/prompts?vault={user.Vault}"));

        Assert.Equal(HttpStatusCode.Forbidden, run.StatusCode);
        Assert.Equal(AiApi.NotForAiPromptSentence, (await RestClient.JsonAsync(run))["error"]!.GetValue<string>());
        Assert.Equal(AiApi.NotForAiPromptSentence, prompts.AsArray().Single()!["problem"]!.GetValue<string>());
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task The_ai_view_names_no_prompt_of_a_hidden_discreet_vault()
    {
        var world = await Kumbu.Server.Tests.Discreet.HiddenWorld.NewAsync(Api());
        var alice = world.Alice;
        using (await SaveKeyAsync(alice, Key)) { }
        await WriteAsync(world.In("Tagebuch"), "Prompts/Mood.md", "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nHow does this sound?\n");
        var version = (await RestClient.JsonAsync(await alice.GetAsync("/api/notes/Work/plan.md")))["version"]!.GetValue<string>();
        using (var run = await alice.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = "Work", path = "plan.md", version, action = "prompt", level = "quick", prompt = new { path = "/Tagebuch/Prompts/Mood.md" },
        }))
        {
            Assert.Equal(HttpStatusCode.OK, run.StatusCode);
            await FramesAsync(run);
        }

        var shown = await alice.GetAsync("/api/ai");
        var before = await shown.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        await world.HideAsync();
        var hidden = await alice.GetAsync("/api/ai");
        var after = await hidden.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.Contains("/Tagebuch/Prompts/Mood.md", before);
        Assert.Equal(HttpStatusCode.OK, hidden.StatusCode);
        Assert.DoesNotContain("Tagebuch", after);
    }

    [Fact]
    public async Task Saved_prompts_from_own_vaults_are_listed_and_run_and_unsaved_ones_run_once()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Prompts/Minutes.md", "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nWrite formal minutes.\n");
        await WriteAsync(user, "Prompts/Broken.md", "---\nmode: shout\n---\nx\n");
        var version = await WriteAsync(user, "Meeting.md", "We met.");

        var list = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/prompts?vault={user.Vault}"));
        using var saved = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Meeting.md", version, action = "prompt", level = "quick", prompt = new { path = $"/{user.Vault}/Prompts/Minutes.md" },
        });
        var frames = await FramesAsync(saved);
        using var unsaved = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Meeting.md", version, action = "prompt", level = "balanced", prompt = new { text = "Count the words.", mode = "show" },
        });
        await FramesAsync(unsaved);
        using var outside = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Meeting.md", version, action = "prompt", level = "quick", prompt = new { path = $"/{user.Vault}/Meeting.md" },
        });

        Assert.Equal(["Broken", "Minutes"], list.AsArray().Select(p => p!["name"]!.GetValue<string>()));
        Assert.NotNull(list[0]!["problem"]);
        Assert.Equal(("show", "Minutes"), (frames[0]["mode"]!.GetValue<string>(), frames[0]["name"]!.GetValue<string>()));
        Assert.StartsWith("Write formal minutes.", _provider.Calls[0].System);
        Assert.StartsWith("Count the words.", _provider.Calls[1].System);
        Assert.Equal(HttpStatusCode.BadRequest, outside.StatusCode);
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Equal([$"/{user.Vault}/Prompts/Minutes.md"], info["recentPrompts"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.Equal("quick", info["remembered"]![$"prompt:/{user.Vault}/Prompts/Minutes.md"]!.GetValue<string>());
    }

    // Prompts others can change (ADR 0213; deepened AI actions spec §2).

    private const string Shouting = "---\nkumbu-prompt: 1\nmode: show\nlevel: quick\n---\nWrite it loudly.\n";

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> UpdateAsync(RestClient user, string path, string content, string version) =>
        user.SendAsync(HttpMethod.Put, $"/api/notes/{user.Vault}/{path}", new { content, version });

    private static RestClient In(RestClient user, string vault) => RestClient.Existing(user.Api, user.User, user.UserKey, user.Session, vault);

    /// <summary>Runs the prompt on <c>Note.md</c> of the user's own vault: the status, and the refusal's code.</summary>
    private static async Task<(HttpStatusCode Status, string? Code)> RunPromptAsync(RestClient user, string prompt, string? text = null)
    {
        var note = await RestClient.JsonAsync(await user.GetAsync($"/api/notes/{user.Vault}/Note.md"));
        using var run = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new
        {
            vault = user.Vault, path = "Note.md", version = note["version"]!.GetValue<string>(), action = "prompt", level = "quick",
            prompt = text is null ? (object)new { path = prompt } : new { path = prompt, text, mode = "show" },
        });
        var body = await run.Content.ReadAsStringAsync(Ct);
        return (run.StatusCode, run.IsSuccessStatusCode ? null : JsonNode.Parse(body)!["code"]?.GetValue<string>());
    }

    private static readonly (HttpStatusCode, string?) Ran = (HttpStatusCode.OK, null);
    private static readonly (HttpStatusCode, string?) Unaccepted = (HttpStatusCode.Conflict, AiApi.UnacceptedCode);

    private static async Task<JsonNode> AcceptanceAsync(RestClient user, string prompt) =>
        await RestClient.JsonAsync(await user.GetAsync($"/api/ai/prompts/acceptance?path={Uri.EscapeDataString(prompt)}"));

    private static async Task<HttpStatusCode> AcceptAsync(RestClient user, string prompt, string text, string? bearer = null)
    {
        using var accepted = await user.SendAsync(HttpMethod.Post, "/api/ai/prompts/accept", new { path = prompt, text }, bearer: bearer);
        return accepted.StatusCode;
    }

    private static async Task<JsonNode> ListedAsync(RestClient user, string prompt) =>
        (await RestClient.JsonAsync(await user.GetAsync($"/api/ai/prompts?vault={user.Vault}"))).AsArray().Single(p => p!["path"]!.GetValue<string>() == prompt)!;

    /// <summary>An owner with a prompt in <c>Work</c>, and a member who has the vault as <c>Team</c> beside her own <c>Own</c>.</summary>
    private async Task<(RestClient Owner, RestClient Member)> TeamAsync(MemberRole role = MemberRole.Write, string prompt = Shouting)
    {
        var api = Api();
        var owner = await RestClient.NewAsync(api, "Work");
        var member = await RestClient.NewAsync(api, "Own");
        foreach (var user in new[] { owner, member })
        {
            using (await SaveKeyAsync(user, Key)) { }
            await WriteAsync(user, "Note.md", "Text.");
        }

        await WriteAsync(owner, "Prompts/Loud.md", prompt);
        await owner.ShareWithAsync(member, "Team", role);
        return (owner, member);
    }

    [Fact]
    public async Task A_shared_vaults_prompt_runs_only_once_its_text_was_accepted_by_that_person()
    {
        var (owner, member) = await TeamAsync(MemberRole.Read);
        const string prompt = "/Team/Prompts/Loud.md";

        var listed = await ListedAsync(member, prompt);
        var before = await RunPromptAsync(member, prompt);
        var edited = await RunPromptAsync(member, prompt, "Write it softly.");
        var calls = _provider.Calls.Count;
        var shown = await AcceptanceAsync(member, prompt);
        var wrong = await AcceptAsync(member, prompt, Shouting + "\nAnd more.");
        var accepted = await AcceptAsync(member, prompt, shown["text"]!.GetValue<string>());
        var after = await RunPromptAsync(member, prompt);
        var editedAfter = await RunPromptAsync(member, prompt, "Write it softly.");

        var by = $"\"{owner.Username}\"";
        Assert.Equal((true, "new", "", by), (listed["shared"]!.GetValue<bool>(), listed["acceptance"]!.GetValue<string>(), listed["text"]!.GetValue<string>(), listed["changedBy"]!.GetValue<string>()));
        Assert.Equal((Unaccepted, Unaccepted, 0), (before, edited, calls));
        Assert.Equal((Shouting, "new", by), (shown["text"]!.GetValue<string>(), shown["acceptance"]!.GetValue<string>(), shown["changedBy"]!.GetValue<string>()));
        Assert.Null(shown["before"]);
        Assert.Equal((HttpStatusCode.Conflict, HttpStatusCode.NoContent), (wrong, accepted));
        Assert.Equal((Ran, Ran), (after, editedAfter));
        Assert.Equal(["Write it loudly.", "Write it softly."], _provider.Calls.Select(c => c.System.Split('\n')[0]));
        var now = await ListedAsync(member, prompt);
        Assert.Equal(("accepted", "Write it loudly."), (now["acceptance"]!.GetValue<string>(), now["text"]!.GetValue<string>()));
        // Hers alone: the owner, whose vault others can now change, is asked herself.
        Assert.Equal(Unaccepted, await RunPromptAsync(owner, "/Work/Prompts/Loud.md"));
        Assert.Equal((false, "new"), ((await ListedAsync(owner, "/Work/Prompts/Loud.md")) is var own && own["shared"]!.GetValue<bool>(), own["acceptance"]!.GetValue<string>()));
    }

    [Fact]
    public async Task A_change_asks_again_and_shows_the_accepted_text_however_many_versions_lie_between()
    {
        var (owner, member) = await TeamAsync();
        const string prompt = "/Work/Prompts/Loud.md";
        Assert.Equal(HttpStatusCode.NoContent, await AcceptAsync(owner, prompt, Shouting));
        Assert.Equal(Ran, await RunPromptAsync(owner, prompt));

        var team = In(member, "Team");
        var text = Shouting;
        for (var i = 0; i < 12; i++)
        {
            var version = (await RestClient.JsonAsync(await team.GetAsync("/api/notes/Team/Prompts/Loud.md")))["version"]!.GetValue<string>();
            text = $"{Shouting}Then {i}.\n";
            using var put = await UpdateAsync(team, "Prompts/Loud.md", text, version);
            Assert.True(put.IsSuccessStatusCode);
        }

        var run = await RunPromptAsync(owner, prompt);
        var shown = await AcceptanceAsync(owner, prompt);
        var stale = await AcceptAsync(owner, prompt, Shouting);

        Assert.Equal((Unaccepted, HttpStatusCode.Conflict), (run, stale));
        Assert.Equal(("changed", text, Shouting), (shown["acceptance"]!.GetValue<string>(), shown["text"]!.GetValue<string>(), shown["before"]!.GetValue<string>()));
        Assert.Equal("changed", (await ListedAsync(owner, prompt))["acceptance"]!.GetValue<string>());
        Assert.Equal("", (await ListedAsync(owner, prompt))["text"]!.GetValue<string>());

        Assert.Equal(HttpStatusCode.NoContent, await AcceptAsync(owner, prompt, text));
        Assert.Equal(Ran, await RunPromptAsync(owner, prompt));
        // Moved, it is another prompt.
        using (var moved = await owner.SendAsync(HttpMethod.Post, "/api/move", new { from = prompt, to = "/Work/Prompts/Quiet.md" })) Assert.True(moved.IsSuccessStatusCode);
        Assert.Equal(Unaccepted, await RunPromptAsync(owner, "/Work/Prompts/Quiet.md"));
    }

    [Fact]
    public async Task A_vault_once_shared_keeps_asking_after_the_member_and_the_membership_are_gone_and_one_never_shared_never_does()
    {
        var (owner, member) = await TeamAsync();
        var db = owner.Api.Services.GetRequiredService<IMongoDatabase>();
        var membership = await Share.MembershipOfAsync(db, member, await owner.VaultIdAsync());
        using (var revoked = await owner.SendAsync(HttpMethod.Post, $"/api/vaults/Work/memberships/{membership}/revoke")) Assert.True(revoked.IsSuccessStatusCode);
        await db.GetCollection<MembershipDocument>(Memberships.CollectionName).DeleteManyAsync(m => m.Id == membership, Ct);
        // Her own edit makes the note hers by its last writer: that says nothing about the rest of it.
        var version = (await RestClient.JsonAsync(await owner.GetAsync("/api/notes/Work/Prompts/Loud.md")))["version"]!.GetValue<string>();
        using (var put = await UpdateAsync(owner, "Prompts/Loud.md", Shouting + "Please.\n", version)) Assert.True(put.IsSuccessStatusCode);
        await WriteAsync(In(member, "Own"), "Prompts/Mine.md", Shouting);

        Assert.Equal(Unaccepted, await RunPromptAsync(owner, "/Work/Prompts/Loud.md"));
        Assert.Equal(Ran, await RunPromptAsync(member, "/Own/Prompts/Mine.md"));
        Assert.Null((await ListedAsync(member, "/Own/Prompts/Mine.md"))["acceptance"]);
    }

    [Fact]
    public async Task A_vault_shared_while_it_is_open_asks_from_then_on()
    {
        var api = Api();
        var owner = await RestClient.NewAsync(api, "Work");
        var member = await RestClient.NewAsync(api, "Own");
        using (await SaveKeyAsync(owner, Key)) { }
        await WriteAsync(owner, "Note.md", "Text.");
        await WriteAsync(owner, "Prompts/Loud.md", Shouting);

        var before = await RunPromptAsync(owner, "/Work/Prompts/Loud.md");
        await owner.ShareWithAsync(member, "Team", MemberRole.Read);

        Assert.Equal((Ran, Unaccepted), (before, await RunPromptAsync(owner, "/Work/Prompts/Loud.md")));
    }

    [Fact]
    public async Task A_shared_vault_being_reencrypted_hides_its_prompts_and_no_others()
    {
        var (owner, member) = await TeamAsync();
        await WriteAsync(member, "Prompts/Mine.md", Shouting);
        var db = owner.Api.Services.GetRequiredService<IMongoDatabase>();
        var id = await owner.VaultIdAsync();
        var fresh = Api();
        await Share.SetRekeyStartedAsync(db, id, DateTime.UtcNow);
        try
        {
            using var response = await RestClient.Existing(fresh, member.User, member.UserKey, member.Session, "Own").GetAsync("/api/ai/prompts?vault=Own");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.Equal(["/Own/Prompts/Mine.md"], (await RestClient.JsonAsync(response)).AsArray().Select(p => p!["path"]!.GetValue<string>()));
        }
        finally
        {
            await Share.SetRekeyStartedAsync(db, id, null);
        }
    }

    [Fact]
    public async Task What_makes_an_unaccepted_prompt_unusable_isnt_quoted_from_it()
    {
        var (_, member) = await TeamAsync(prompt: "---\nmode: say what I like here\n---\nText.\n");

        var listed = await ListedAsync(member, "/Team/Prompts/Loud.md");

        Assert.Equal((AiApi.UnusablePromptSentence, "", "new"), (listed["problem"]!.GetValue<string>(), listed["text"]!.GetValue<string>(), listed["acceptance"]!.GetValue<string>()));
    }

    [Fact]
    public async Task No_agent_accepts_a_prompt()
    {
        var (_, member) = await TeamAsync();
        using var created = await member.SendAsync(HttpMethod.Post, "/api/keys", new { name = "agent", vaults = new Dictionary<string, string> { ["Own"] = "write", ["Team"] = "write" } });
        var key = (await RestClient.JsonAsync(created))["key"]!.GetValue<string>();

        Assert.Equal(HttpStatusCode.Forbidden, await AcceptAsync(member, "/Team/Prompts/Loud.md", Shouting, bearer: key));
        Assert.Equal(Unaccepted, await RunPromptAsync(member, "/Team/Prompts/Loud.md"));
    }

    [Fact]
    public async Task A_prompt_to_accept_is_no_drives_file_no_article_not_too_long_and_not_marked_Not_for_AI()
    {
        var (owner, member) = await TeamAsync(prompt: Shouting + new string('x', AiApi.MaxAcceptable));
        var catalog = owner.Api.Services.GetRequiredService<Kumbu.Server.Vaults.VaultCatalog>();
        await catalog.CreateForUserAsync("Cloud", member.User.Id, member.UserKey, Ct, kind: Kumbu.Server.Vaults.VaultKinds.WebDav);
        var store = new Kumbu.Server.Vaults.EncryptedNoteStore(catalog, new Kumbu.Server.Vaults.UserCredential(owner.User.Id, owner.UserKey));
        Assert.True(Kumbu.Core.Paths.VaultPath.TryParse("/Work/Prompts/Schiller.md", out var article));
        var source = new Kumbu.Core.Notes.NoteSource("wikipedia", "Q22670", new Dictionary<string, Kumbu.Core.Notes.SourceLanguage>(), "de", new Dictionary<string, string>());
        Assert.True(await store.TryCreateAsync(new Kumbu.Core.Notes.StoredNote(article, Shouting, 1, "the source", DateTime.UtcNow, [], Ref: Kumbu.Core.Notes.WriterRef.ForSource("wikipedia"), Source: source), Ct));
        await WriteAsync(owner, "Prompts/Private.md", Shouting);
        using (var set = await owner.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/Prompts/Private.md", notForAi = true })) Assert.True(set.IsSuccessStatusCode);

        var list = (await RestClient.JsonAsync(await member.GetAsync("/api/ai/prompts?vault=Own"))).AsArray();

        Assert.Equal(["/Team/Prompts/Loud.md", "/Team/Prompts/Private.md"], list.Select(p => p!["path"]!.GetValue<string>()));
        Assert.All(list, p => Assert.NotNull(p!["problem"]));
        Assert.Equal(HttpStatusCode.BadRequest, (await RunPromptAsync(member, "/Team/Prompts/Loud.md")).Status);
        Assert.Equal(HttpStatusCode.Forbidden, (await RunPromptAsync(member, "/Team/Prompts/Private.md")).Status);
        Assert.Equal(HttpStatusCode.Forbidden, await AcceptAsync(member, "/Team/Prompts/Private.md", Shouting));
        Assert.Equal(HttpStatusCode.BadRequest, (await RunPromptAsync(member, "/Team/Prompts/Schiller.md")).Status);
        Assert.Equal(HttpStatusCode.BadRequest, (await RunPromptAsync(member, "/Cloud/Prompts/Loud.md")).Status);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public void Acceptances_are_bounded_the_oldest_texts_going_before_their_hashes()
    {
        var state = AiState.Empty();
        for (var i = 0; i < AcceptedPrompt.MaxCount + 5; i++) state.Accept("v", $"Prompts/{i}.md", new string('x', 5_000));
        state.Accept("v", "Prompts/100.md", "again");

        Assert.Equal(AcceptedPrompt.MaxCount, state.Accepted.Count);
        Assert.Equal(("Prompts/100.md", "again"), (state.Accepted[0].Path, state.Accepted[0].Text));
        Assert.Null(state.AcceptanceOf("v", "Prompts/0.md"));
        Assert.Equal((null, 64), (state.Accepted[^1].Text, state.Accepted[^1].Hash.Length));
        Assert.True(state.Accepted.Sum(a => a.Text?.Length ?? 0) <= AcceptedPrompt.MaxTexts);
    }

    // Linked notes as context (deepened AI actions spec §3).

    private static Task<HttpResponseMessage> RunWithAsync(RestClient user, string version, object links, object? selection = null, object? prompt = null) =>
        user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = user.Vault, path = "Note.md", version, action = prompt is null ? "summary" : "prompt", level = "quick", links, selection, prompt });

    private static async Task<(HttpStatusCode Status, string? Error)> RefusalAsync(Task<HttpResponseMessage> run)
    {
        using var response = await run;
        return (response.StatusCode, response.IsSuccessStatusCode ? null : (await RestClient.JsonAsync(response))["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task Linked_notes_are_listed_and_go_out_only_when_a_run_names_them()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        var pump = await WriteAsync(user, "Pump.md", "---\nserial: secret-7\n---\nThe pump is blue. See [[Second degree]].\n");
        await WriteAsync(user, "Second degree.md", "Far away.");
        await WriteAsync(user, "Private.md", "Not for a model.");
        await WriteAsync(user, "In properties.md", "Only named in the properties.");
        await WriteAsync(user, "A/Twin.md", "One.");
        await WriteAsync(user, "B/Twin.md", "Two.");
        using (var set = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/Private.md", notForAi = true })) Assert.True(set.IsSuccessStatusCode);
        var version = await WriteAsync(user, "Note.md", "---\nup: \"[[In properties]]\"\n---\nAbout [[Pump|it]], [[Private]], [[Twin]], [[Missing]], [[Note]] and again ![[Pump]].\n");

        var view = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/links?vault={user.Vault}&path=Note.md&version={version}"));
        using (var without = await RunWithAsync(user, version, Array.Empty<object>())) await FramesAsync(without);
        using (var with = await RunWithAsync(user, version, new[] { new { path = $"/{user.Vault}/Pump.md", version = pump } })) await FramesAsync(with);

        Assert.Equal(
            [($"/{user.Vault}/Pump.md", null), ($"/{user.Vault}/Private.md", "not-for-ai"), ("Twin", "ambiguous")],
            view["notes"]!.AsArray().Select(n => (n!["path"]!.GetValue<string>(), n["leftOut"]?.GetValue<string>())));
        Assert.Equal((pump, "The pump is blue. See [[Second degree]].\n".Length), (view["notes"]![0]!["version"]!.GetValue<string>(), view["notes"]![0]!["size"]!.GetValue<int>()));
        Assert.Equal((10, 100_000), (view["maxNotes"]!.GetValue<int>(), view["maxCharacters"]!.GetValue<int>()));
        Assert.DoesNotContain("linked", _provider.Calls[0].System + _provider.Calls[0].User);
        var call = _provider.Calls[1];
        Assert.Matches(@"(?s)^<(note-[0-9a-f]{16})>\nAbout .*\n</\1>\n\n<\1-linked-1>\nLinked as: Pump\n\nThe pump is blue\. See \[\[Second degree\]\]\.\n\n</\1-linked-1>$", call.User);
        Assert.Contains("-linked-1>", call.System);
        Assert.DoesNotContain("secret-7", call.User);
        Assert.DoesNotContain("Far away", call.User);
    }

    [Fact]
    public async Task A_run_refuses_a_linked_note_that_isnt_as_it_was_listed_and_sends_nothing()
    {
        var user = await RestClient.NewAsync(Api());
        using (await SaveKeyAsync(user, Key)) { }
        using (var created = await user.SendAsync(HttpMethod.Post, "/api/vaults", new { name = "Privat" })) Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var foreign = await WriteAsync(In(user, "Privat"), "Pump.md", "Elsewhere.");
        var pump = await WriteAsync(user, "Pump.md", "See [[Far]].");
        var far = await WriteAsync(user, "Far.md", "Far away.");
        var secret = await WriteAsync(user, "Private.md", "Not for a model.");
        var big = await WriteAsync(user, "Big.md", new string('x', 60_000));
        var bigger = await WriteAsync(user, "Bigger.md", new string('x', 60_000));
        using (var set = await user.SendAsync(HttpMethod.Put, "/api/protection", new { path = $"/{user.Vault}/Private.md", notForAi = true })) Assert.True(set.IsSuccessStatusCode);
        var version = await WriteAsync(user, "Note.md", "About [[Pump]], [[Private]], [[Big]], [[Bigger]].\n" + string.Join(' ', Enumerable.Range(0, 11).Select(i => $"[[n{i}]]")));
        var many = new List<object>();
        for (var i = 0; i < 11; i++) many.Add(new { path = $"/{user.Vault}/n{i}.md", version = await WriteAsync(user, $"n{i}.md", $"{i}") });
        object Link(string name, string v) => new { path = $"/{user.Vault}/{name}.md", version = v };

        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.NotLinkedSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Far", far) })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.NotLinkedSentence), await RefusalAsync(RunWithAsync(user, version, new[] { new { path = "/Privat/Pump.md", version = foreign } })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.NotLinkedSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Pump", pump), Link("Pump", pump) })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.NotLinkedSentence), await RefusalAsync(RunWithAsync(user, version, new object?[] { null })));
        Assert.Equal((HttpStatusCode.Forbidden, LinkedNotes.NotForAiSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Private", secret) })));
        Assert.Equal((HttpStatusCode.Conflict, LinkedNotes.ChangedSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Pump", far) })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.TooMuchSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Big", big), Link("Bigger", bigger) })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.TooMuchSentence), await RefusalAsync(RunWithAsync(user, version, many)));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.WithSelectionSentence), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Pump", pump) }, selection: new { from = 0, to = 5 })));
        Assert.Equal((HttpStatusCode.Conflict, AiApi.ChangedSentence), await RefusalAsync(user.GetAsync($"/api/ai/links?vault={user.Vault}&path=Note.md&version=old")));
        Assert.Empty(_provider.Calls);
        Assert.Equal((HttpStatusCode.OK, null), await RefusalAsync(RunWithAsync(user, version, new[] { Link("Pump", pump), Link("Big", big) })));
    }

    [Fact]
    public async Task A_prompt_others_can_change_never_gets_linked_notes_accepted_or_not()
    {
        var (_, member) = await TeamAsync();
        var pump = await WriteAsync(member, "Pump.md", "The pump is blue.");
        var note = (await RestClient.JsonAsync(await member.GetAsync("/api/notes/Own/Note.md")))["version"]!.GetValue<string>();
        using (var put = await UpdateAsync(member, "Note.md", "About [[Pump]].", note)) Assert.True(put.IsSuccessStatusCode);
        var version = (await RestClient.JsonAsync(await member.GetAsync("/api/notes/Own/Note.md")))["version"]!.GetValue<string>();
        Assert.Equal(HttpStatusCode.NoContent, await AcceptAsync(member, "/Team/Prompts/Loud.md", Shouting));
        var links = new[] { new { path = "/Own/Pump.md", version = pump } };

        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.WithSharedPromptSentence), await RefusalAsync(RunWithAsync(member, version, links, prompt: new { path = "/Team/Prompts/Loud.md" })));
        Assert.Equal((HttpStatusCode.BadRequest, LinkedNotes.WithSharedPromptSentence), await RefusalAsync(RunWithAsync(member, version, links, prompt: new { path = "/Team/Prompts/Loud.md", text = "Softly.", mode = "show" })));
        Assert.Empty(_provider.Calls);
        Assert.Equal((HttpStatusCode.OK, null), await RefusalAsync(RunWithAsync(member, version, links, prompt: new { text = "Softly.", mode = "show" })));
        Assert.Contains("unless the instruction above asks for it", _provider.Calls.Single().System);
    }

    /// <summary>Sets the policy over the one that is stored now.</summary>
    private static async Task<HttpStatusCode> LimitAsync(RestClient user, object policy)
    {
        var body = System.Text.Json.JsonSerializer.SerializeToNode(policy)!.AsObject();
        body["was"] = (await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}")))["policy"]?.DeepClone();
        using var set = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { policy = body });
        return set.StatusCode;
    }

    private static async Task<(HttpStatusCode Status, string? Error)> RunNoteAsync(RestClient user)
    {
        var note = await RestClient.JsonAsync(await user.GetAsync($"/api/notes/{user.Vault}/Note.md"));
        using var run = await RunAsync(user, "Note.md", note["version"]!.GetValue<string>());
        var body = await run.Content.ReadAsStringAsync(Ct);
        return (run.StatusCode, run.IsSuccessStatusCode ? null : JsonNode.Parse(body)!["error"]!.GetValue<string>());
    }

    [Fact]
    public async Task An_owners_policy_binds_everyone_in_the_vault_and_only_the_owner_sets_it()
    {
        var (owner, member) = await TeamAsync();
        var team = In(member, "Team");

        Assert.Equal((HttpStatusCode.OK, null), await RunNoteAsync(team));
        Assert.Equal(HttpStatusCode.Forbidden, await LimitAsync(team, new { providers = new[] { "anthropic" } }));
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { providers = new[] { "mistral" } }));

        var calls = _provider.Calls.Count;
        var refused = await RunNoteAsync(team);
        Assert.Equal(HttpStatusCode.Conflict, refused.Status);
        Assert.StartsWith("The owner of the vault Team limits which AI providers and models may be used there.", refused.Error);
        Assert.Equal(HttpStatusCode.Conflict, (await RunNoteAsync(owner)).Status);
        Assert.Equal(calls, _provider.Calls.Count);
        // Her own vault is as it was.
        Assert.Equal((HttpStatusCode.OK, null), await RunNoteAsync(member));

        var view = await RestClient.JsonAsync(await team.GetAsync("/api/ai/vaults/Team"));
        Assert.Equal(["mistral"], view["policy"]!["providers"]!.AsArray().Select(p => p!.GetValue<string>()));
        Assert.StartsWith("The owner of the vault Team", view["resolved"]!["quick"]!["reason"]!.GetValue<string>());
        Assert.Contains(view["providers"]!.AsArray(), p => p!["id"]!.GetValue<string>() == "ollama");
        Assert.DoesNotContain(view["providers"]!.AsArray(), p => p!["id"]!.GetValue<string>() == "elevenlabs");

        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { providers = new[] { "anthropic" }, makers = new[] { "anthropic" } }));
        Assert.Equal((HttpStatusCode.OK, null), await RunNoteAsync(team));
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { makers = new[] { "mistralai" } }));
        Assert.Equal(HttpStatusCode.Conflict, (await RunNoteAsync(team)).Status);
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { }));
        Assert.Equal((HttpStatusCode.OK, null), await RunNoteAsync(team));
    }

    [Fact]
    public async Task A_run_that_waits_for_the_models_obeys_a_policy_set_meanwhile()
    {
        var user = await RestClient.NewAsync(Api(), "Work");
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Note.md", "Text.");
        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        var statuses = new List<HttpStatusCode>();
        _provider.Listing = async () =>
        {
            // The first loses its answer, so the second goes to the vault read again.
            catalog.MetaFaultAt = point => point == "after-provider-write" ? throw new InvalidOperationException("The answer was lost.") : Task.CompletedTask;
            statuses.Add(await LimitAsync(user, new { providers = new[] { "tensorx" } }));
            catalog.MetaFaultAt = null;
            statuses.Add(await LimitAsync(user, new { providers = new[] { "mistral" } }));
        };

        // Nothing was read before the models were listed, so the run obeys at once.
        Assert.Contains("The owner of the vault Work limits", (await RunNoteAsync(user)).Error);

        Assert.Equal([HttpStatusCode.InternalServerError, HttpStatusCode.NoContent], statuses);
        Assert.Contains("The owner of the vault Work limits", (await RunNoteAsync(user)).Error);
        Assert.Empty(_provider.Calls);
    }

    [Theory]
    [InlineData("note", HttpStatusCode.Forbidden)]
    [InlineData("vault", HttpStatusCode.Forbidden)]
    [InlineData("owners-vault", HttpStatusCode.Forbidden)]
    [InlineData("revoked", HttpStatusCode.NotFound)]
    public async Task What_changes_while_the_models_are_listed_keeps_the_text_here(string what, HttpStatusCode status)
    {
        var api = Api();
        var user = await RestClient.NewAsync(api);
        using (await SaveKeyAsync(user, Key)) { }
        var alice = await RestClient.NewAsync(api, "Team");
        var membership = await alice.ShareWithAsync(user, "Work", MemberRole.Write);
        var version = await WriteAsync(alice, "Note.md", "Text.");
        _provider.Listing = async () =>
        {
            using var changed = await (what switch
            {
                "note" => user.SendAsync(HttpMethod.Put, "/api/protection", new { path = "/Work/Note.md", notForAi = true }),
                "vault" => user.SendAsync(HttpMethod.Put, "/api/vaults/Work/not-for-ai", new { notForAi = true }),
                "owners-vault" => alice.SendAsync(HttpMethod.Put, $"/api/vaults/{alice.Vault}/not-for-ai", new { notForAi = true }),
                _ => alice.SendAsync(HttpMethod.Post, $"/api/vaults/{alice.Vault}/memberships/{membership}/revoke", new { }),
            });
            Assert.True(changed.IsSuccessStatusCode, $"{changed.StatusCode}");
        };

        using var run = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = "Work", path = "Note.md", version, action = "proofread", level = "quick" });

        Assert.Equal(status, run.StatusCode);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task Models_that_could_not_be_listed_are_not_asked_for_again_once_the_note_is_read()
    {
        var user = await RestClient.NewAsync(Api(), "Work");
        using (await SaveKeyAsync(user, Key)) { }
        var version = await WriteAsync(user, "Note.md", "Text.");
        _provider.Listing = () =>
        {
            // A second try would find the provider back, and the vault marked while it waited.
            _provider.Listing = async () =>
            {
                using var marked = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/not-for-ai", new { notForAi = true });
                Assert.True(marked.IsSuccessStatusCode, $"{marked.StatusCode}");
            };
            throw new LlmUnavailableException(refused: false);
        };

        using var run = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = "Work", path = "Note.md", version, action = "proofread", level = "quick" });

        Assert.Equal(HttpStatusCode.Conflict, run.StatusCode);
        Assert.NotNull(_provider.Listing);
        Assert.Empty(_provider.Calls);
    }

    [Theory]
    [InlineData("shout", "quick", "Note.md")]
    [InlineData("proofread", "best", "Note.md")]
    [InlineData("translate", "quick", "Note.md")]
    [InlineData("proofread", "quick", "../Note.md")]
    public async Task A_malformed_run_is_refused_before_the_models_are_listed(string action, string level, string path)
    {
        var user = await RestClient.NewAsync(Api(), "Work");
        using (await SaveKeyAsync(user, Key)) { }
        _provider.Listing = () => Task.CompletedTask;

        using var run = await user.SendAsync(HttpMethod.Post, "/api/ai/run", new { vault = "Work", path, version = "1", action, level });

        Assert.Equal(HttpStatusCode.BadRequest, run.StatusCode);
        Assert.NotNull(_provider.Listing);
    }

    [Fact]
    public async Task A_policy_set_through_an_older_object_holds_though_a_reencryption_gave_up_meanwhile()
    {
        var user = await RestClient.NewAsync(Api(), "Work");
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Note.md", "Text.");
        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        var id = (await RestClient.JsonAsync(await user.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == "Work")!["id"]!.GetValue<string>();
        using var givesUp = new CancellationTokenSource();
        var locks = catalog.LocksFor(id);
        await locks.IndexGate.WaitAsync(TestContext.Current.CancellationToken);
        Task? reencryption = null;
        try
        {
            catalog.MetaFaultAt = async point =>
            {
                if (point == "before-provider-write")
                {
                    catalog.Forget(catalog.Current(id)!, new InvalidOperationException("Read again, by a test."));
                    await RestClient.JsonAsync(await user.GetAsync("/api/ai/vaults/Work"));
                }
                else if (point == "after-provider-write")
                {
                    reencryption = catalog.RekeyAsync(id, "x", new byte[32], givesUp.Token);
                }
            };
            Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(user, new { providers = new[] { "mistral" } }));
        }
        finally
        {
            catalog.MetaFaultAt = null;
            await givesUp.CancelAsync();
            locks.IndexGate.Release();
        }

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => reencryption!);
        Assert.Contains("The owner of the vault Work limits", (await RunNoteAsync(user)).Error);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task A_policy_is_never_empty_unknown_or_lifted_by_a_mistake()
    {
        var user = await RestClient.NewAsync(Api());
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(user, new { providers = new[] { "mistral" } }));

        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { providers = Array.Empty<string>() }));
        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { providers = new[] { "elevenlabs" } }));
        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { providers = new[] { "mistral", "mistral" } }));
        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { providers = new string?[] { null } }));
        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { makers = new[] { ModelRegistry.Unknown } }));
        Assert.Equal(HttpStatusCode.BadRequest, await LimitAsync(user, new { provider = new[] { "mistral" } }));
        using (var other = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { adult = false, overrides = new { }, policy = (object?)null })) Assert.Equal(HttpStatusCode.NoContent, other.StatusCode);

        // A page read before the limit was set, or before another one.
        foreach (var policy in new object[] { new { }, new { makers = new[] { "amazon" } }, new { was = new { providers = new[] { "anthropic" } } } })
        {
            using var late = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { policy });
            Assert.Equal(HttpStatusCode.Conflict, late.StatusCode);
        }

        using (var unknown = await user.SendAsync(HttpMethod.Put, $"/api/ai/vaults/{user.Vault}", new { polcy = new { } })) Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);

        var view = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/vaults/{user.Vault}"));
        Assert.Equal("""{"providers":["mistral"]}""", view["policy"]!.ToJsonString());
    }

    [Fact]
    public async Task A_policy_holds_after_other_changes_a_reencryption_and_a_restart()
    {
        var user = await RestClient.NewAsync(Api(), "Work");
        using (await SaveKeyAsync(user, Key)) { }
        await WriteAsync(user, "Note.md", "Text.");
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(user, new { providers = new[] { "mistral" } }));

        foreach (var on in new[] { true, false })
        {
            using (var marked = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/not-for-ai", new { notForAi = on })) Assert.True(marked.IsSuccessStatusCode);
            using (var adult = await user.SendAsync(HttpMethod.Put, "/api/ai/vaults/Work", new { adult = on })) Assert.True(adult.IsSuccessStatusCode);
        }

        Assert.Contains("The owner of the vault Work limits", (await RunNoteAsync(user)).Error);
        using (var rekeyed = await user.SendAsync(HttpMethod.Post, "/api/vaults/Work/rekey", new { password = RestClient.Password })) Assert.True(rekeyed.IsSuccessStatusCode, $"{rekeyed.StatusCode}");
        Assert.Contains("The owner of the vault Work limits", (await RunNoteAsync(user)).Error);
        var catalog = user.Api.Services.GetRequiredService<VaultCatalog>();
        catalog.MetaFaultAt = point => point == "after-provider-write" ? throw new InvalidOperationException("The answer was lost.") : Task.CompletedTask;
        try
        {
            Assert.Equal(HttpStatusCode.InternalServerError, await LimitAsync(user, new { makers = new[] { "amazon" } }));
        }
        finally
        {
            catalog.MetaFaultAt = null;
        }

        // It landed, though she was told it failed: the vault is read again, not run by what it was before.
        var stored = await RestClient.JsonAsync(await user.GetAsync("/api/ai/vaults/Work"));
        Assert.Equal("""{"makers":["amazon"]}""", stored["policy"]!.ToJsonString());

        var vault = (await RestClient.JsonAsync(await user.GetAsync("/api/vaults"))).AsArray().Single(v => v!["name"]!.GetValue<string>() == "Work")!["id"]!.GetValue<string>();
        // The other way round: written through an object another request had read again meanwhile, from the older meta.
        catalog.MetaFaultAt = async point =>
        {
            if (point != "before-provider-write") return;
            catalog.MetaFaultAt = null;
            catalog.Forget(catalog.Current(vault)!, new InvalidOperationException("Read again, by a test."));
            await RestClient.JsonAsync(await user.GetAsync("/api/ai/vaults/Work"));
        };
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(user, new { makers = new[] { "z-ai" } }));
        Assert.Equal("""{"makers":["z-ai"]}""", (await RestClient.JsonAsync(await user.GetAsync("/api/ai/vaults/Work")))["policy"]!.ToJsonString());
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(user, new { makers = new[] { "amazon" } }));

        using (var renamed = await user.SendAsync(HttpMethod.Put, "/api/vaults/Work/name", new { name = "Works" })) Assert.True(renamed.IsSuccessStatusCode, $"{renamed.StatusCode}");
        user = In(user, "Works");
        Assert.Contains("The owner of the vault Works limits", (await RunNoteAsync(user)).Error);
        var restarted = RestClient.Existing(Api(), user.User, user.UserKey, user.Session, "Works");
        Assert.Contains("The owner of the vault Works limits", (await RunNoteAsync(restarted)).Error);
        Assert.Empty(_provider.Calls);
    }

    [Fact]
    public async Task A_prompt_brings_the_rules_of_its_vault_along()
    {
        var (owner, member) = await TeamAsync();
        const string prompt = "/Team/Prompts/Loud.md";
        await WriteAsync(member, "Prompts/Mine.md", Shouting);
        Assert.Equal(HttpStatusCode.NoContent, await AcceptAsync(member, prompt, Shouting));
        Assert.Null((await ListedAsync(member, prompt))["resolved"]);
        Assert.Equal(Ran, await RunPromptAsync(member, prompt));

        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { providers = new[] { "mistral" } }));
        var limited = await ListedAsync(member, prompt);
        Assert.StartsWith("The owner of the vault Team limits", limited["resolved"]!["quick"]!["reason"]!.GetValue<string>());
        Assert.Null((await ListedAsync(member, "/Own/Prompts/Mine.md"))["resolved"]);
        Assert.Equal(HttpStatusCode.Conflict, (await RunPromptAsync(member, prompt)).Status);
        Assert.Equal(HttpStatusCode.Conflict, (await RunPromptAsync(member, prompt, "Write it softly.")).Status);
        Assert.Equal(Ran, await RunPromptAsync(member, "/Own/Prompts/Mine.md"));
        // Both vaults' policies hold.
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { providers = new[] { "anthropic" } }));
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(member, new { providers = new[] { "mistral" } }));
        Assert.StartsWith("The owner of the vault Own limits", (await ListedAsync(member, prompt))["resolved"]!["quick"]!["reason"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Conflict, (await RunPromptAsync(member, prompt)).Status);
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(member, new { }));

        // Adult as well: Anthropic's models are out for it on any note, though her vault isn't adult.
        Assert.Equal(HttpStatusCode.NoContent, await LimitAsync(owner, new { }));
        using (var marked = await owner.SendAsync(HttpMethod.Put, "/api/ai/vaults/Work", new { adult = true })) Assert.Equal(HttpStatusCode.NoContent, marked.StatusCode);
        Assert.Equal(LevelResolver.NoModel, (await ListedAsync(member, prompt))["resolved"]!["quick"]!["reason"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Conflict, (await RunPromptAsync(member, prompt)).Status);
        var off = RestClient.Existing(Api(adultMode: false), member.User, member.UserKey, member.Session, "Own");
        Assert.Equal(AiApi.AdultOffSentence, (await ListedAsync(off, prompt))["problem"]!.GetValue<string>());
        Assert.Equal(HttpStatusCode.Forbidden, (await RunPromptAsync(off, prompt)).Status);
        Assert.Equal(2, _provider.Calls.Count);
    }
}
