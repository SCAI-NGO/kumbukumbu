// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.External;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Wikipedia;
using Kumbu.Core.Zotero;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Kumbu.Server.Zotero;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Wikipedia;

/// <summary><c>sh external</c> for the request's caller (external notes design §7), over <see cref="WikipediaArticles"/> and
/// <see cref="ZoteroItems"/>: they check the folder's vault and the rights, and keep an agent within its limits; here the
/// server's switches, the limits of the REST API, which source a note is of, and their refusals as the shell's.</summary>
internal sealed class ShellExternal(
    WikipediaArticles articles, RequestCaller caller, IOptions<KumbuOptions> options, ZoteroItems? zotero = null, EncryptedNoteStore? notes = null) : IExternalSources
{
    /// <summary>Wikipedia and Zotero, each while it is switched on.</summary>
    public IReadOnlyList<string> Offered => [.. new[] { options.Value.Wikipedia.Enabled ? NoteSources.Wikipedia : null, ZoteroOn ? NoteSources.Zotero : null }.OfType<string>()];

    private bool ZoteroOn => options.Value.Zotero.Enabled && zotero is not null;

    /// <summary>Zotero with her connection only (her agent's key opens it); Wikipedia always.</summary>
    public async Task<bool> ReadyAsync(string source, CancellationToken ct) => source != NoteSources.Zotero || (ZoteroOn && await zotero!.ConnectedAsync(ct));

    public Task<IReadOnlyList<ExternalRow>> SearchAsync(string source, string words, string? folder, ExternalFilter? filter, CancellationToken ct)
    {
        if (words.Length > WikipediaApi.MaxQuery) throw Invalid($"the words are at most {WikipediaApi.MaxQuery} characters.");
        if (filter is { } f && (f.Library?.Length > WikipediaApi.MaxInput || f.Collection?.Length > WikipediaApi.MaxInput))
        {
            throw Invalid($"a library or a collection is at most {WikipediaApi.MaxInput} characters.");
        }

        if (source == NoteSources.Zotero)
        {
            return ZoteroAsync<IReadOnlyList<ExternalRow>>(async z =>
                [.. (await z.SearchAsync(words.Length == 0 ? null : words, filter?.Library, filter?.Collection, filter?.Annotated ?? false, folder, ct)).Select(Row)]);
        }

        if (filter is not null) throw Invalid("--library, --collection and --annotated are Zotero's.");
        return AskAsync<IReadOnlyList<ExternalRow>>(source, async () => [.. (await articles.SearchAsync(words, folder, ct)).Select(Row)]);
    }

    public Task<IReadOnlyList<ExternalOutcome>> AddAsync(string source, IReadOnlyList<string> inputs, string folder, CancellationToken ct)
    {
        if (inputs.Count > WikipediaApi.MaxInputs) throw Invalid($"add at most {WikipediaApi.MaxInputs} at a time.");
        if (inputs.Any(i => i.Length > WikipediaApi.MaxInput)) throw Invalid($"a link, an id or a title is at most {WikipediaApi.MaxInput} characters.");
        if (source == NoteSources.Zotero) return ZoteroAsync<IReadOnlyList<ExternalOutcome>>(async z => [.. (await z.AddAsync(inputs, folder, ct)).Select(Outcome)]);
        return AskAsync<IReadOnlyList<ExternalOutcome>>(source, async () => [.. (await articles.AddAsync(inputs, folder, ct)).Select(Outcome)]);
    }

    /// <summary>One note, by the source it is of; every note under a folder, or (both null) every note in each vault the
    /// caller may write, or an agent's change there would wait for approval in, of each source offered.</summary>
    public async Task<IReadOnlyList<ExternalOutcome>> UpdateAsync(string? note, string? folder, CancellationToken ct)
    {
        if (note is not null && await SourceOfAsync(note, ct) == NoteSources.Zotero)
        {
            return await ZoteroAsync<IReadOnlyList<ExternalOutcome>>(async z => [.. (await z.UpdateAsync(note, null, ct)).Select(Outcome)]);
        }

        var outcomes = new List<ExternalOutcome>();
        if (note is not null || options.Value.Wikipedia.Enabled || !ZoteroOn) outcomes.AddRange(await WikipediaUpdateAsync(note, folder, ct));
        if (note is null && ZoteroOn)
        {
            try
            {
                outcomes.AddRange(await ZoteroAsync<IReadOnlyList<ExternalOutcome>>(async z =>
                {
                    if (folder is not null) return [.. (await z.UpdateAsync(null, folder, ct)).Select(Outcome)];
                    var all = new List<ExternalOutcome>();
                    foreach (var vault in await WritableAsync(ct)) all.AddRange((await z.UpdateAsync(null, "/" + vault.Name, ct)).Select(Outcome));
                    return all;
                }));
            }
            catch (ExternalRefusal e) when (outcomes.Count > 0)
            {
                // The articles' outcomes stand, and why her Zotero items weren't updated beside them.
                outcomes.Add(new ExternalOutcome("Zotero", null, e.Message, Code: e.Code));
            }
        }

        return outcomes;
    }

    public Task<ExternalOutcome> UnjoinAsync(string note, CancellationToken ct) =>
        ZoteroAsync(async z => Outcome(await z.UnjoinAsync(note, ct)));

    /// <summary>The source of the note at <paramref name="note"/>; not read from a drive, whose files are read live from its
    /// server and are no source's.</summary>
    private async Task<string?> SourceOfAsync(string note, CancellationToken ct) =>
        notes is not null && VaultPath.TryParse(note, out var at) && !at.IsRoot && await notes.VaultInfoAsync(at.Segments[0], ct) is not { Drive: true }
        && await notes.GetAsync(at, ct) is { Source: { } source } ? source.Type : null;

    /// <summary>The vaults the caller may write, or an agent's change there would wait for approval in; not her skills
    /// vault, where no source's note may go, nor a drive, whose files are read live from its server.</summary>
    private async Task<IEnumerable<VaultAccess>> WritableAsync(CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).Where(v => !(v.Vault.Kind == VaultKinds.Skills && v.IsOwner && v.Membership is null) && v.Vault.Kind != VaultKinds.WebDav &&
            (caller.IsAgent && v.ReadOnlyCode == Refusals.NeedsApproval ? v with { ReadOnlyCode = null } : v).Protected(caller.Kind == CallerKind.Session).Writable);

    private Task<IReadOnlyList<ExternalOutcome>> WikipediaUpdateAsync(string? note, string? folder, CancellationToken ct) =>
        AskAsync<IReadOnlyList<ExternalOutcome>>(NoteSources.Wikipedia, async () =>
        {
            if (note is not null || folder is not null) return [.. (await articles.UpdateAsync(note, folder, ct)).Select(Outcome)];
            var outcomes = new List<ExternalOutcome>();
            foreach (var vault in await WritableAsync(ct)) outcomes.AddRange((await articles.UpdateAsync(null, "/" + vault.Name, ct)).Select(Outcome));
            return outcomes;
        });

    /// <summary>A call to Zotero items, its refusals as the shell's; the switch is checked by the items themselves.</summary>
    private async Task<T> ZoteroAsync<T>(Func<ZoteroItems, Task<T>> call)
    {
        if (zotero is null) throw new ExternalRefusal("Zotero isn't offered here.", ShellErrorKind.Refused);
        try
        {
            return await call(zotero);
        }
        catch (ZoteroRefusedException e)
        {
            var kind = e.Code switch
            {
                ZoteroRefusedException.NotItem => ShellErrorKind.NotFound,
                ZoteroRefusedException.NotFolder or ZoteroRefusedException.Invalid => ShellErrorKind.Invalid,
                ZoteroRefusedException.Changed => ShellErrorKind.Conflict,
                ZoteroRefusedException.RateLimited => ShellErrorKind.Unavailable,
                _ => ShellErrorKind.Refused,
            };
            throw new ExternalRefusal(Said(e.Code, e.Message), kind, kind is ShellErrorKind.Refused or ShellErrorKind.Unavailable ? e.Code : null);
        }
        catch (ZoteroUnavailableException e)
        {
            throw new ExternalRefusal(e.Message, ShellErrorKind.Unavailable);
        }
    }

    /// <summary>A Zotero hit as a row: its library and key as the item, as an add takes it; its title; as the description its
    /// creators and year, its type, whether it has a PDF, its annotations and, in a shared vault, how many of hers stay out.</summary>
    private static ExternalRow Row(ZoteroHitView hit)
    {
        var parts = new List<string>();
        if (string.Join(", ", new[] { hit.Creators, hit.Year }.Where(p => !string.IsNullOrEmpty(p))) is { Length: > 0 } by) parts.Add(by);
        if (hit.ItemType.Length > 0) parts.Add(ZoteroNote.TypeName(hit.ItemType));
        parts.Add(hit.HasPdf ? "PDF" : "no PDF");
        if (hit.Annotations > 0) parts.Add(hit.Annotations == 1 ? "1 annotation" : $"{hit.Annotations} annotations");
        if (hit.PrivateCount > 0) parts.Add($"{hit.PrivateCount} tagged private stay out");
        return new($"{hit.Library}/{hit.Key}", [new ExternalLanguage("", hit.Title, string.Join(" · ", parts))], false, hit.AlreadyIn, hit.Joins);
    }

    /// <summary>Zotero items' sentence as an agent is told it: without her connection, where to make it (Zotero items
    /// design §8), not the web app's "Connect your Zotero library first".</summary>
    private static string Said(string? code, string sentence) => code == ZoteroRefusedException.NotConnected ? NotConnected : sentence;

    private const string NotConnected = "connect Zotero in Settings › Data sources › Zotero first";

    /// <summary>A Zotero outcome, its line saying where: "added as /Work/A.md: PDF stored, your annotations 2".</summary>
    private static ExternalOutcome Outcome(ZoteroOutcome outcome)
    {
        var line = outcome.Line switch
        {
            null => null,
            var l when l.StartsWith("added: ", StringComparison.Ordinal) => $"added as {outcome.Path}: {l["added: ".Length..]}",
            var l when l.StartsWith("joined: ", StringComparison.Ordinal) => $"joined {outcome.Path}: {l["joined: ".Length..]}",
            var l => l,
        };
        var refusal = outcome.Refusal is null ? null : Said(outcome.Code, outcome.Refusal);
        return new(outcome.Input, outcome.Path, refusal, outcome.Unchanged, outcome.Code, outcome.Proposal, Line: line);
    }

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

    private static ExternalOutcome Outcome(AddOutcome outcome) => new(outcome.Input, outcome.Path, outcome.Refusal, outcome.Unchanged, outcome.Code, outcome.Proposal, outcome.Images, outcome.ImagesLeft, outcome.OutOfSpace, FactsMissed: outcome.FactsMissed);

    private static ExternalRefusal Invalid(string sentence) => new(sentence, ShellErrorKind.Invalid);
}
