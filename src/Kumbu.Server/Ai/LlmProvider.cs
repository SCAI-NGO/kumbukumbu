// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Runtime.CompilerServices;
using Anthropic;
using Anthropic.Exceptions;
using Anthropic.Models.Messages;

namespace Kumbu.Server.Ai;

/// <summary>One call: the model's name at the upstream, an effort it takes (null for a model that takes none), the system
/// text, the user text and the output limit.</summary>
public sealed record LlmCall(string Model, string? Effort, string System, string User, int MaxTokens);

/// <summary>What a call streams: <c>thinking</c>, <c>text</c> (with <see cref="Text"/>), <c>done</c> (with the stop reason
/// and token counts) or <c>error</c> (with a kind of <see cref="LlmErrors"/>).</summary>
public sealed record LlmEvent(string Type, string? Text = null, string? Stop = null, long In = 0, long Out = 0, string? Error = null)
{
    public static readonly LlmEvent Thinking = new("thinking");

    public static LlmEvent Delta(string text) => new("text", text);

    public static LlmEvent Done(string stop, long input, long output) => new("done", Stop: stop, In: input, Out: output);

    public static LlmEvent Failed(string kind) => new("error", Error: kind);
}

/// <summary>The kinds of error a provider reports, one list for every provider.</summary>
public static class LlmErrors
{
    public const string Key = "key";
    public const string Rate = "rate";
    public const string TooLong = "too-long";
    public const string Unavailable = "unavailable";
}

/// <summary>An upstream couldn't list its models: the key was refused (<see cref="Refused"/>) or it couldn't be reached.</summary>
public sealed class LlmUnavailableException(bool refused) : Exception(refused ? "The key was refused." : "The provider can't be reached.")
{
    public bool Refused { get; } = refused;
}

/// <summary>What a key check says: good, refused by the provider, or the provider couldn't be reached.</summary>
public enum KeyCheck { Good, Refused, Unavailable }

/// <summary>
/// An upstream (more AI providers spec §2): one fixed host, named in the code (ADR 0178, ADR 0183), so that no person or
/// agent can point the server anywhere else. Which models it offers it says itself; the registry knows what they are.
/// The actions, the settings and the result view know only this.
/// </summary>
public interface ILlmProvider
{
    string Id { get; }

    string Name { get; }

    /// <summary>Where a person gets a key.</summary>
    string KeyUrl { get; }

    Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct);

    /// <summary>The names of the models the key may use; throws <see cref="LlmUnavailableException"/> when they can't be
    /// listed.</summary>
    Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct);

    IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, CancellationToken ct);
}

/// <summary>
/// Anthropic's Claude through the official SDK and the Messages API, streaming. Thinking stays adaptive (Claude Opus 5.5
/// and Sonnet 5.5 refuse it off); effort goes as <c>output_config.effort</c>. No refusal fallback (spec §10.1): a refusal
/// ends as one, with the text so far.
/// </summary>
public sealed class AnthropicProvider : ILlmProvider
{
    public string Id => "anthropic";

    public string Name => "Anthropic · Claude";

    public string KeyUrl => "https://platform.claude.com/settings/keys";

    // One connection pool for every person's calls; the key goes with each client, never into the shared one.
    // No redirects, as the server's other outbound clients follow none; a connect timeout, so a host that drops packets can't stall a call.
    private static readonly HttpClient Http = new(new SocketsHttpHandler { AllowAutoRedirect = false, ConnectTimeout = TimeSpan.FromSeconds(10) }) { Timeout = Timeout.InfiniteTimeSpan };

    private static AnthropicClient Client(string key) => new() { ApiKey = key, HttpClient = Http, MaxRetries = 1 };

    public async Task<KeyCheck> CheckKeyAsync(string key, CancellationToken ct)
    {
        try
        {
            await Client(key).Models.List(cancellationToken: ct);
            return KeyCheck.Good;
        }
        catch (AnthropicUnauthorizedException)
        {
            return KeyCheck.Refused;
        }
        catch (AnthropicForbiddenException)
        {
            return KeyCheck.Refused;
        }
        catch (Exception e) when (e is AnthropicException or HttpRequestException)
        {
            return KeyCheck.Unavailable;
        }
    }

    public async Task<IReadOnlyList<string>> ListModelsAsync(string key, CancellationToken ct)
    {
        try
        {
            var page = await Client(key).Models.List(cancellationToken: ct);
            return [.. page.Items.Select(m => m.ID)];
        }
        catch (Exception e) when (e is AnthropicUnauthorizedException or AnthropicForbiddenException)
        {
            throw new LlmUnavailableException(refused: true);
        }
        catch (Exception e) when (e is AnthropicException or HttpRequestException)
        {
            throw new LlmUnavailableException(refused: false);
        }
    }

    public async IAsyncEnumerable<LlmEvent> StreamAsync(LlmCall call, string key, [EnumeratorCancellation] CancellationToken ct)
    {
        var parameters = new MessageCreateParams
        {
            Model = call.Model,
            MaxTokens = call.MaxTokens,
            System = call.System,
            OutputConfig = call.Effort is null ? null : new OutputConfig { Effort = call.Effort switch { "low" => Effort.Low, "high" => Effort.High, _ => Effort.Medium } },
            Messages = [new UserMessageParam { Content = call.User }],
        };

        var events = Client(key).Messages.CreateStreaming(parameters, ct).GetAsyncEnumerator(ct);
        string? stop = null;
        long input = 0, output = 0;
        var thinking = false;
        try
        {
            while (true)
            {
                LlmEvent? next = null;
                string? failure = null;
                try
                {
                    if (!await events.MoveNextAsync()) break;
                    var e = events.Current;
                    if (e.TryPickStart(out var start))
                    {
                        input = start.Message.Usage.InputTokens;
                    }
                    else if (e.TryPickContentBlockStart(out var block) && block.ContentBlock.TryPickThinking(out _) && !thinking)
                    {
                        thinking = true;
                        next = LlmEvent.Thinking;
                    }
                    else if (e.TryPickContentBlockDelta(out var delta) && delta.Delta.TryPickText(out var text))
                    {
                        next = LlmEvent.Delta(text.Text);
                    }
                    else if (e.TryPickDelta(out var messageDelta))
                    {
                        stop = messageDelta.Delta.StopReason?.Raw() ?? stop;
                        output = messageDelta.Usage.OutputTokens;
                    }
                }
                catch (AnthropicUnauthorizedException) { failure = LlmErrors.Key; }
                catch (AnthropicForbiddenException) { failure = LlmErrors.Key; }
                catch (AnthropicRateLimitException) { failure = LlmErrors.Rate; }
                catch (AnthropicBadRequestException e) when (e.Message.Contains("too long", StringComparison.OrdinalIgnoreCase)
                    || e.Message.Contains("context", StringComparison.OrdinalIgnoreCase)) { failure = LlmErrors.TooLong; }
                catch (Exception e) when (e is AnthropicException or HttpRequestException) { failure = LlmErrors.Unavailable; }

                if (failure is not null)
                {
                    yield return LlmEvent.Failed(failure);
                    yield break;
                }

                if (next is not null) yield return next;
            }
        }
        finally
        {
            await events.DisposeAsync();
        }

        yield return LlmEvent.Done(stop ?? "end_turn", input, output);
    }
}
