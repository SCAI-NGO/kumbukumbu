// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.External;
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Wikipedia;

/// <summary><c>sh external</c> for the request's caller (external notes design §7), over <see cref="WikipediaArticles"/>,
/// Wikipedia being the one source there is: it checks the folder's vault and the rights, and keeps an agent within its
/// limits; here the server's switch, the limits of the REST API, and its refusals as the shell's.</summary>
internal sealed class ShellExternal(WikipediaArticles articles, RequestCaller caller, IOptions<KumbuOptions> options) : IExternalSources
{
    public IReadOnlyList<string> Offered => options.Value.Wikipedia.Enabled ? [NoteSources.Wikipedia] : [];

    public Task<IReadOnlyList<ExternalRow>> SearchAsync(string source, string words, string? folder, CancellationToken ct)
    {
        if (words.Length > WikipediaApi.MaxQuery) throw Invalid($"the words are at most {WikipediaApi.MaxQuery} characters.");
        return AskAsync<IReadOnlyList<ExternalRow>>(source, async () => [.. (await articles.SearchAsync(words, folder, ct)).Select(Row)]);
    }

    public Task<IReadOnlyList<ExternalOutcome>> AddAsync(string source, IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        if (inputs.Count > WikipediaApi.MaxInputs) throw Invalid($"add at most {WikipediaApi.MaxInputs} at a time.");
        if (inputs.Any(i => i.Length > WikipediaApi.MaxInput)) throw Invalid($"a link, an id or a title is at most {WikipediaApi.MaxInput} characters.");
        return AskAsync<IReadOnlyList<ExternalOutcome>>(source, async () => [.. (await articles.AddAsync(inputs, folder, ct)).Select(Outcome)]);
    }

    /// <summary>One note, every note under a folder, or (both null) every note in each vault the caller may write, or an
    /// agent's change there would wait for approval in.</summary>
    public Task<IReadOnlyList<ExternalOutcome>> UpdateAsync(string? note, string? folder, CancellationToken ct) =>
        AskAsync<IReadOnlyList<ExternalOutcome>>(NoteSources.Wikipedia, async () =>
        {
            if (note is not null || folder is not null) return [.. (await articles.UpdateAsync(note, folder, ct)).Select(Outcome)];
            var outcomes = new List<ExternalOutcome>();
            // Drives hold no articles: each of their files would be read live from its server.
            foreach (var vault in (await caller.OpenVaultsAsync(ct)).Where(v => v.Vault.Kind != VaultKinds.WebDav &&
                         (caller.IsAgent && v.ReadOnlyCode == Refusals.NeedsApproval ? v with { ReadOnlyCode = null } : v).Protected(caller.Kind == CallerKind.Session).Writable))
            {
                outcomes.AddRange((await articles.UpdateAsync(null, "/" + vault.Name, ct)).Select(Outcome));
            }

            return outcomes;
        });

    public Task<IReadOnlyList<string>> LanguagesAsync(CancellationToken ct) => articles.LanguagesAsync(ct);

    /// <summary>Asks nothing of the source, so it stands while the source is switched off.</summary>
    public Task SetMainAsync(string note, string language, CancellationToken ct)
    {
        if (!WikipediaLanguages.IsKnown(language)) throw Invalid($"{language} isn't the code of a Wikipedia language, such as en.");
        return RefusalsAsync(async () =>
        {
            await articles.SetMainAsync(note, language, ct);
            return true;
        });
    }

    /// <summary>A call that may ask the source: only while the server offers it (<c>KUMBU_WIKIPEDIA</c>); <c>KUMBU_CURL</c>
    /// doesn't decide it (external notes design §5.4).</summary>
    private Task<T> AskAsync<T>(string source, Func<Task<T>> call)
    {
        if (source != NoteSources.Wikipedia) throw new ExternalRefusal($"{source} isn't offered here.", ShellErrorKind.Refused);
        return RefusalsAsync(() => options.Value.Wikipedia.Enabled ? call() : throw WikipediaRefusedException.Off());
    }

    /// <summary>The articles' refusals as the shell's: a read-only vault's code, the server switch's and the agents' limit's
    /// pass with their sentence.</summary>
    private static async Task<T> RefusalsAsync<T>(Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (WikipediaRefusedException e)
        {
            var kind = e.Code switch
            {
                WikipediaRefusedException.NotArticle => ShellErrorKind.NotFound,
                WikipediaRefusedException.NotFolder or WikipediaRefusedException.NotStored or WikipediaRefusedException.TooLarge => ShellErrorKind.Invalid,
                WikipediaRefusedException.Changed => ShellErrorKind.Conflict,
                WikipediaRefusedException.RateLimited => ShellErrorKind.Unavailable,
                _ => ShellErrorKind.Refused,
            };

            throw new ExternalRefusal(e.Message, kind, kind is ShellErrorKind.Refused or ShellErrorKind.Unavailable ? e.Code : null);
        }
        catch (Exception e) when (e is WikipediaBusyException or WikipediaUnavailableException)
        {
            throw new ExternalRefusal(e.Message, ShellErrorKind.Unavailable);
        }
    }

    private static ExternalRow Row(SearchRow row) =>
        new(row.Item, [.. row.Languages.Select(l => new ExternalLanguage(l.Language, l.Title, l.Description))], row.Disambiguation, row.Already);

    private static ExternalOutcome Outcome(AddOutcome outcome) => new(outcome.Input, outcome.Path, outcome.Refusal, outcome.Unchanged, outcome.Code, outcome.Proposal, outcome.Images, outcome.ImagesLeft, outcome.OutOfSpace);

    private static ExternalRefusal Invalid(string sentence) => new(sentence, ShellErrorKind.Invalid);
}
