// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using Kumbu.Server.Ai;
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

        public string Id => _real.Id;

        public string Name => _real.Name;

        public string KeyUrl => _real.KeyUrl;

        public IReadOnlyList<LlmModel> Models => _real.Models;

        public Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct) => Task.FromResult(key == Key ? KeyCheck.Good : KeyCheck.Refused);

        public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
        {
            lock (Calls) Calls.Add(call);
            await Task.Yield();
            yield return LlmEvent.Thinking;
            yield return LlmEvent.Delta("Fixed ");
            yield return LlmEvent.Delta("text.");
            yield return LlmEvent.Done("end_turn", 10, 3);
        }
    }

    private WebApplicationFactory<Program> Api(bool enabled = true)
    {
        var api = app.PublicApi.WithWebHostBuilder(b =>
        {
            b.UseSetting("Kumbu:AiActions:Enabled", enabled ? "true" : "false");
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
        Assert.Equal("0042", info["keys"]![0]!["last4"]!.GetValue<string>());
        Assert.DoesNotContain(Key, await raw.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Equal("anthropic/claude-haiku-5-5", info["levels"]!["quick"]!["model"]!.GetValue<string>());

        using var removed = await user.SendAsync(HttpMethod.Delete, "/api/ai/keys/anthropic");
        Assert.Empty((await RestClient.JsonAsync(await user.GetAsync("/api/ai")))["keys"]!.AsArray());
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
        Assert.Equal(["start", "thinking", "text", "text", "done"], frames.Select(f => f["t"]!.GetValue<string>()));
        Assert.Equal(("Claude Opus 5.5", "high", "replace"), (frames[0]["model"]!.GetValue<string>(), frames[0]["effort"]!.GetValue<string>(), frames[0]["mode"]!.GetValue<string>()));
        var call = Assert.Single(_provider.Calls);
        Assert.Equal("claude-opus-5-5", call.Model);
        Assert.Equal("<note>\nkumbu square is grate\n\n</note>", call.User);
        Assert.Contains("- Kumbu² (note-taking app)", call.System);
        Assert.Contains("- Ines Varga (coordinator)", call.System);
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));
        Assert.Equal("thorough", info["remembered"]!["proofread"]!.GetValue<string>());
        await WriteAsync(user, "Empty.md", "---\nglossary: true\n---\nNothing here.\n");
        var sources = await RestClient.JsonAsync(await user.GetAsync($"/api/ai/glossary?vault={user.Vault}"));
        Assert.Equal(["/" + user.Vault + "/Empty.md", "/" + user.Vault + "/Glossary.md", "/" + user.Vault + "/Names.md"], sources.AsArray().Select(x => x!["path"]!.GetValue<string>()));
        Assert.NotNull(sources[0]!["problem"]);
        Assert.Equal(1, sources[1]!["count"]!.GetValue<int>());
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
    public async Task Settings_take_only_curated_models_and_efforts_they_take()
    {
        var user = await RestClient.NewAsync(Api());

        using var unknown = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { levels = new { quick = new { model = "anthropic/claude-latest", effort = "low" } } });
        using var effort = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new { levels = new { quick = new { model = "anthropic/claude-haiku-5-5", effort = "max" } } });
        using var saved = await user.SendAsync(HttpMethod.Put, "/api/ai/settings", new
        {
            levels = new { quick = new { model = "anthropic/claude-sonnet-5-5", effort = "low" } },
            glossary = new[] { new { term = "Tidesson", note = "studio" } },
        });
        var info = await RestClient.JsonAsync(await user.GetAsync("/api/ai"));

        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, effort.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, saved.StatusCode);
        Assert.Equal("anthropic/claude-sonnet-5-5", info["levels"]!["quick"]!["model"]!.GetValue<string>());
        Assert.Equal("anthropic/claude-haiku-5-5", info["defaults"]!["quick"]!["model"]!.GetValue<string>());
        Assert.Equal("Tidesson", info["glossary"]![0]!["term"]!.GetValue<string>());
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
}
