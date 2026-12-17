// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>sh ai providers</c> (providers admin design §9) over a fake port: what it prints of the server's answers.</summary>
public class AiCommandTests
{
    private sealed class FakeAiProviders(params CapabilityLine[] lines) : IAiProviders
    {
        public Task<IReadOnlyList<CapabilityLine>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<CapabilityLine>>(lines);
    }

    private static Task<ShellResult> Run(IAiProviders? providers, string line)
    {
        var store = new InMemoryNoteStore();
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        var shell = new Shell(store, new NoteWriter(store, time, new FixedCaller(Writers.Dev)), new NoteMover(store, time, new FixedCaller(Writers.Dev)), aiProviders: providers);
        return shell.RunAsync(line, CancellationToken.None);
    }

    [Fact]
    public async Task Providers_lists_each_capability_with_its_state()
    {
        var result = await Run(new FakeAiProviders(
            new("embeddings", "Ollama", [], null, null, "requests", null, []),
            new("read", null, [], null, null, "characters", null, []),
            new("dictate", null, ["ElevenLabs"], 22, 60, "minutes", null, []),
            new("llm", null, ["TensorX"], 12400, 50000, "tokens", "medium", ["Anthropic"])), "ai providers");

        Assert.False(result.IsError);
        Assert.Equal(
            """
            embeddings  by the server (Ollama). Nothing to do.
            read        not offered on this server; their admin hasn't set one up.
            dictate     server: ElevenLabs, 22 of 60 minutes used this month
            llm         server: TensorX, 12,400 of 50,000 tokens used this month; models up to medium
                        Anthropic: they may add their own key in Settings › Services
            """, result.Output);
    }

    [Fact]
    public async Task Providers_says_no_limit_and_lists_own_keys_without_a_server_key()
    {
        var result = await Run(new FakeAiProviders(new("llm", null, ["TensorX", "Mistral"], 5, null, "tokens", null, ["Anthropic"]), new("read", null, [], null, null, "characters", null, ["X"])), "ai providers");

        Assert.Equal(
            """
            llm         server: TensorX / Mistral, no limit
                        Anthropic: they may add their own key in Settings › Services
            read        X: they may add their own key in Settings › Services
            """, result.Output);
    }

    [Fact]
    public async Task Without_a_subcommand_it_says_so_and_without_a_server_it_lists_nothing()
    {
        Assert.Equal(ShellErrorKind.Invalid, (await Run(null, "ai")).Kind);
        var none = await Run(null, "ai providers");
        Assert.False(none.IsError);
        Assert.Equal("", none.Output);
    }
}
