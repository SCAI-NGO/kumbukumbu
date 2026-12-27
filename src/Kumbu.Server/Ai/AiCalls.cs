// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Diagnostics;
using System.Globalization;
using System.Runtime.CompilerServices;
using Kumbu.Server.Accounts;
using Kumbu.Server.Api;
using Kumbu.Server.Providers;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Ai;

/// <summary>Where a call goes: the model at its upstream with the effort, the key it runs on, whether that is a budgeted key
/// of the server's; <see cref="Adult"/>: a vault it draws on is adult.</summary>
public sealed record AiRoute(Offer Offer, ILlmProvider Provider, string Key, bool Budgeted, string? Effort, bool Adult);

/// <summary>
/// What every AI action does around a provider's call (understanding documents spec §1), whatever it works on: choosing the
/// model under the vaults' rules and the budget, then streaming, charging and logging. No content, name or key is logged.
/// </summary>
public sealed class AiCalls(
    VaultCatalog catalog, AiUpstreams upstreams, ProviderUsage usage, ModelRegistry registry, IMemoryCache cache, AccountSettings settings, IOptions<KumbuOptions> options,
    ILogger<AiCalls> log)
{
    /// <summary>What a picture counts where the charge is an estimate: about what one of 1.2 megapixels costs.</summary>
    public const int PictureTokens = 1_600;

    /// <summary>The models a run may take, for <see cref="RouteAsync"/>. Listing them can take a while: what is read after this
    /// is as it is when the run begins.</summary>
    public async Task<List<Offer>> ListModelsAsync(User user, AiState state, CancellationToken ct) =>
        (await AiApi.OffersAsync(user, state, upstreams, registry, cache, ct)).Offers;

    /// <summary>
    /// The route of a call at <paramref name="level"/> on something in <paramref name="vault"/>, whose rules hold with those of
    /// <paramref name="promptVault"/>, a saved prompt's; <paramref name="vision"/>: it sends pictures. Throws the refusal
    /// (403, 409, or 429 with <see cref="AiApi.BudgetCode"/>): 409 with <see cref="AiApi.UntoldCode"/> too, while she wasn't
    /// told that text goes to this provider on the server's key (ADR 0228). The rules are read here, not handed in, as they may change
    /// while the models are listed. That happens here, unless <paramref name="listed"/> has them: an upstream that couldn't be
    /// listed would be asked again, after what is sent was read and checked.
    /// </summary>
    public async Task<AiRoute> RouteAsync(
        User user, byte[] userKey, AiState state, VaultAccess vault, VaultAccess? promptVault, string level, bool vision, CancellationToken ct, List<Offer>? listed = null)
    {
        var offers = listed ?? await ListModelsAsync(user, state, ct);
        var maxGroup = await upstreams.MaxGroupAsync(ct);
        // Listing the models can take a while: a vault read again meanwhile may have other rules by now, unknown to the object
        // this run holds; a change made through that object shows in it.
        if (new[] { vault, promptVault }.OfType<VaultAccess>().Any(v => !ReferenceEquals(catalog.Current(v.Id), v.Vault)))
        {
            throw new ApiException(StatusCodes.Status409Conflict, AiApi.VaultChangedSentence);
        }

        // A prompt's text goes to the provider too, so its vault's rules hold beside the note's.
        var rules = VaultRules.Of(vault, promptVault);
        if (rules.Adult && !options.Value.AiActions.AdultMode) throw new ApiException(StatusCodes.Status403Forbidden, AiApi.AdultOffSentence);

        var resolved = LevelResolver.Resolve(
            offers, registry, rules, level, state.Levels.GetValueOrDefault(level), state.VaultLevels.GetValueOrDefault(vault.Id)?.GetValueOrDefault(level), maxGroup, vision);
        if (resolved.Offer is not { } offer) throw new ApiException(StatusCodes.Status409Conflict, resolved.Reason!);
        var provider = (await upstreams.OfferedAsync(user, ct)).FirstOrDefault(p => p.Id == offer.Upstream);
        if (provider is null || await upstreams.KeyForAsync(user, state, offer.Upstream, ct) is not { Key: var key, Server: var onServerKey })
        {
            throw new ApiException(StatusCodes.Status409Conflict, LevelResolver.NoUpstream);
        }

        // Only the server's keys are budgeted: the operator pays for them, never a person's own. The admin's own endpoints
        // run on their hardware and are not (spec §7).
        var budgeted = onServerKey && !AiUpstreams.IsEndpoint(offer.Upstream);
        if (budgeted)
        {
            try
            {
                await usage.CheckAsync(user, Capabilities.Llm, ct);
            }
            catch (ProviderBudgetSpentException e)
            {
                throw new ApiException(
                    StatusCodes.Status429TooManyRequests,
                    $"{(e.Everyone ? AiApi.BudgetEveryoneSentence : AiApi.BudgetPersonSentence)} until {e.Renews.ToString("d MMMM", CultureInfo.InvariantCulture)}. You can add your own key in Settings › Services.",
                    code: AiApi.BudgetCode);
            }

            // The same keys: the admin chose this company, not she. A key of her own is her yes (ADR 0228).
            if (!(await settings.ReadAsync(user.Id, userKey, ct)).ProvidersTold.Contains(offer.Upstream))
            {
                throw new ApiException(StatusCodes.Status409Conflict, AiApi.UntoldSentence(offer.Upstream), type: offer.Upstream, code: AiApi.UntoldCode);
            }
        }

        return new AiRoute(offer, provider, key, budgeted, resolved.Effort, rules.Adult);
    }

    /// <summary>The call's events as they come, without <c>usage</c> and without the model's think blocks. However it ends, it
    /// is charged and logged as <paramref name="action"/>.</summary>
    public async IAsyncEnumerable<LlmEvent> StreamAsync(AiRoute route, LlmCall call, string userId, string action, [EnumeratorCancellation] CancellationToken ct)
    {
        var watch = Stopwatch.StartNew();
        LlmEvent? last = null;
        var strip = route.Offer.Model.Quirks?.StripThink == true ? new ThinkStripper() : null;
        // What the run used, for a charge without the provider's count: the input it reported early, else the characters
        // sent; the characters streamed, reasoning included.
        long reportedIn = 0, thought = 0, streamed = 0;
        try
        {
            await foreach (var e in route.Provider.StreamAsync(call, route.Key, ct))
            {
                if (e.Type == "usage")
                {
                    reportedIn = e.In;
                    continue;
                }

                if (e.Type == "thinking") thought = Math.Max(thought, e.In);
                if (e.Type == "text") streamed += e.Text!.Length;
                if (e.Type is "done" or "error")
                {
                    last = e;
                    if (strip?.Flush() is { Length: > 0 } rest) yield return LlmEvent.Delta(rest);
                }

                if (e.Type != "text") yield return e;
                else if ((strip is null ? e.Text : strip.Push(e.Text!)) is { Length: > 0 } text) yield return LlmEvent.Delta(text);
            }
        }
        finally
        {
            // A run on the server's keys is charged what it used however it ends, as the provider bills it: what the provider
            // reported, else an estimate of a token per four characters sent and streamed (a run stopped, failed, or on an
            // upstream that reports no usage). A call is free only when the upstream answered with an error and nothing had
            // arrived before it (no usage, reasoning or text); one stopped before anything arrived is charged the estimate of
            // its input. A failing charge is logged and never replaces the exception already on its way.
            var refused = last is { Type: "error" } && reportedIn == 0 && thought + streamed == 0;
            if (route.Budgeted && !refused)
            {
                var input = last is { Type: "done", In: > 0 } ? last.In : reportedIn > 0 ? reportedIn : Estimate(call);
                var output = last is { Type: "done", Out: > 0 } ? last.Out : Quarter(thought + streamed);
                try
                {
                    await usage.AddAsync(userId, Capabilities.Llm, input + output, CancellationToken.None);
                }
                catch (Exception e)
                {
                    log.LogError(e, "Charging AI action use to user {UserId} failed", userId);
                }
            }

            log.LogInformation(
                "AI action {Action} by user {UserId}: {Provider} {Model} {Effort}, {In} in, {Out} out, {Ms} ms, {Outcome}",
                action, userId, route.Provider.Id, route.Offer.Model.Id, route.Effort, last?.In ?? 0, last?.Out ?? 0, watch.ElapsedMilliseconds,
                last?.Error ?? last?.Stop ?? "cancelled");
        }
    }

    private static long Estimate(LlmCall call) =>
        Quarter(call.System.Length + (call.Parts?.Sum(p => p.Text?.Length ?? 0) ?? call.User.Length)) + (long)PictureTokens * call.Pictures;

    private static long Quarter(long chars) => (chars + 3) / 4;
}
