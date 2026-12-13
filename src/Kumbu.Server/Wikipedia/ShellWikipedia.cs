// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Wikipedia;

/// <summary><c>sh wikipedia</c> for the request's caller (mount vaults design §8), over <see cref="WikipediaArticles"/>,
/// which checks her vault, "May fetch from the web" and writes the fetch log; here the admin's switch for her, the
/// server's curl switch for agents, the limits of the REST API, and its refusals as the shell's.</summary>
internal sealed class ShellWikipedia(WikipediaArticles articles, MountPolicy mounts, RequestCaller caller, IOptions<KumbuOptions> options) : IWikipedia
{
    public Task<IReadOnlyList<WikiRow>> SearchAsync(string query, CancellationToken ct)
    {
        if (query.Length > WikipediaApi.MaxQuery) throw Invalid($"the words are at most {WikipediaApi.MaxQuery} characters.");
        return AskAsync<IReadOnlyList<WikiRow>>(async () => [.. (await articles.SearchAsync(query, ct)).Select(Row)], ct);
    }

    public Task<IReadOnlyList<WikiOutcome>> AddAsync(IReadOnlyList<string> inputs, string? folder, CancellationToken ct)
    {
        if (inputs.Count > WikipediaApi.MaxInputs) throw Invalid($"add at most {WikipediaApi.MaxInputs} articles at a time.");
        if (inputs.Any(i => i.Length > WikipediaApi.MaxInput)) throw Invalid($"a link or title is at most {WikipediaApi.MaxInput} characters.");
        return AskAsync<IReadOnlyList<WikiOutcome>>(async () => [.. (await articles.AddAsync(inputs, folder, ct)).Select(Outcome)], ct);
    }

    public Task<IReadOnlyList<WikiOutcome>> UpdateAsync(string? path, CancellationToken ct) =>
        AskAsync<IReadOnlyList<WikiOutcome>>(async () => [.. (await articles.UpdateAsync(path, ct)).Select(Outcome)], ct);

    public Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct) => articles.LanguagesAsync(ct);

    public const string FetchingOff = "Your admin has switched off fetching from the web, so agents can't fetch from Wikipedia here.";

    /// <summary>A call that may ask Wikipedia: only with her Wikipedia vaults allowed, as the REST API's; for an agent,
    /// only while the server fetches from the web at all (ADR 0060): a "May fetch" granted while curl was on doesn't
    /// outlast the switch. Her own session isn't an agent and asks regardless.</summary>
    private async Task<T> AskAsync<T>(Func<Task<T>> call, CancellationToken ct)
    {
        if (caller.Kind != CallerKind.Session && !options.Value.Curl.Enabled) throw new WikipediaRefusal(FetchingOff, ShellErrorKind.Refused);
        if (caller.User is not { } user || !await mounts.AllowedAsync(user.Id, VaultKinds.Wikipedia, ct))
        {
            throw new WikipediaRefusal("the person's admin doesn't allow Wikipedia vaults for them.", ShellErrorKind.Refused);
        }

        try
        {
            return await call();
        }
        catch (WikipediaRefusedException e)
        {
            var kind = e.Code switch
            {
                WikipediaRefusedException.NoVault or WikipediaRefusedException.NotArticle => ShellErrorKind.NotFound,
                WikipediaRefusedException.NotHere => ShellErrorKind.Invalid,
                WikipediaRefusedException.Changed => ShellErrorKind.Conflict,
                _ => ShellErrorKind.Refused,
            };

            // A read-only vault's code, or Fetcher's, whose sentence names the switch and links to it.
            throw new WikipediaRefusal(e.Message, kind, kind == ShellErrorKind.Refused ? e.Code : null);
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException)
        {
            throw new WikipediaRefusal(e.Message, ShellErrorKind.Unavailable);
        }
    }

    private static WikiRow Row(SearchRow row) =>
        new(row.Item, [.. row.Languages.Select(l => new WikiLanguage(l.Language, l.Title, l.Description))], row.Disambiguation, row.Already);

    private static WikiOutcome Outcome(AddOutcome outcome) => new(outcome.Input, outcome.Path, outcome.Refusal, outcome.Unchanged);

    private static WikipediaRefusal Invalid(string sentence) => new(sentence, ShellErrorKind.Invalid);
}
