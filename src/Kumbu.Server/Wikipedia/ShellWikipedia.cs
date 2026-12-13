// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Wikipedia;

/// <summary><c>sh wikipedia</c> for the request's caller (mount vaults design §8), over <see cref="WikipediaArticles"/>,
/// which checks the folder's vault, "May fetch from the web" and writes the fetch log; here the server's switch, the
/// limits of the REST API, and its refusals as the shell's.</summary>
internal sealed class ShellWikipedia(WikipediaArticles articles, RequestCaller caller, IOptions<KumbuOptions> options) : IWikipedia
{
    public Task<IReadOnlyList<WikiRow>> SearchAsync(string query, CancellationToken ct)
    {
        if (query.Length > WikipediaApi.MaxQuery) throw Invalid($"the words are at most {WikipediaApi.MaxQuery} characters.");
        return AskAsync<IReadOnlyList<WikiRow>>(async () => [.. (await articles.SearchAsync(query, null, ct)).Select(Row)]);
    }

    public Task<IReadOnlyList<WikiOutcome>> AddAsync(IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        if (inputs.Count > WikipediaApi.MaxInputs) throw Invalid($"add at most {WikipediaApi.MaxInputs} articles at a time.");
        if (inputs.Any(i => i.Length > WikipediaApi.MaxInput)) throw Invalid($"a link or title is at most {WikipediaApi.MaxInput} characters.");
        return AskAsync<IReadOnlyList<WikiOutcome>>(async () => [.. (await articles.AddAsync(inputs, folder, ct)).Select(Outcome)]);
    }

    /// <summary>One article, or (null) every article in each vault the caller may write.</summary>
    public Task<IReadOnlyList<WikiOutcome>> UpdateAsync(string? path, CancellationToken ct) => AskAsync<IReadOnlyList<WikiOutcome>>(async () =>
    {
        if (path is not null) return [.. (await articles.UpdateAsync(path, null, ct)).Select(Outcome)];
        var outcomes = new List<WikiOutcome>();
        foreach (var vault in (await caller.OpenVaultsAsync(ct)).Where(v => v.Protected(caller.Kind == CallerKind.Session).Writable))
        {
            outcomes.AddRange((await articles.UpdateAsync(null, "/" + vault.Name, ct)).Select(Outcome));
        }

        return outcomes;
    });

    public Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct) => articles.LanguagesAsync(ct);

    /// <summary>A call that may ask Wikipedia: only while the server offers it (<c>KUMBU_WIKIPEDIA</c>), as the REST
    /// API's; <c>KUMBU_CURL</c> doesn't decide it (external notes design §5.4).</summary>
    private async Task<T> AskAsync<T>(Func<Task<T>> call)
    {
        try
        {
            if (!options.Value.Wikipedia.Enabled) throw WikipediaRefusedException.Off();
            return await call();
        }
        catch (WikipediaRefusedException e)
        {
            var kind = e.Code switch
            {
                WikipediaRefusedException.NotArticle => ShellErrorKind.NotFound,
                WikipediaRefusedException.NotFolder => ShellErrorKind.Invalid,
                WikipediaRefusedException.Changed => ShellErrorKind.Conflict,
                _ => ShellErrorKind.Refused,
            };

            // A read-only vault's code, the server switch's, or Fetcher's, whose sentence names the switch and links to it.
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
