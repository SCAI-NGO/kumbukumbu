// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text.RegularExpressions;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Kumbu.Server.Zotero;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Kumbu.Server.Proposals;

/// <summary>A proposal in the list: the agent, the vault (as the person sees it), the notes it touches, its times; <c>drive</c>: for one on
/// a drive, what it does to its one file (<c>create</c>, <c>replace</c> or <c>delete</c>).</summary>
public sealed record ProposalSummaryView(
    string Id, string Agent, string Vault, IReadOnlyList<string> Paths, DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, string? Drive = null);

public sealed record ProposalsView(IReadOnlyList<ProposalSummaryView> Proposals);

public sealed record ProposalCountView(int Count);

/// <summary>
/// One note of a proposal for review: its path; <c>before</c>, the note as it is now (null for a new note); <c>after</c>,
/// what the agent wants; <c>version</c>, the current note's, which the approval sends back; <c>stale</c>, the note changed
/// since the agent read it; <c>blocked</c>, why it can't be applied (removed, or created meanwhile; for an external note
/// also updated meanwhile, or its item added to the vault meanwhile: <c>already</c>), or null; <c>links</c>, every link out
/// of Kumbu² in the agent's text that the note doesn't have now (none for an external note: its links are its source's);
/// <c>source</c>, for an external note the agent added or updated, what it is (external notes design §7): its text comes
/// from the source, so there is nothing to compare.
/// </summary>
public sealed record ProposalNoteView(
    string Path, bool New, string? Before, string After, string? Version, bool Stale, string? Blocked, IReadOnlyList<string> Links, string? Message,
    ProposalSourceView? Source = null);

/// <summary>An external note in a proposal: its source's type, its title in its main language, its languages (the main
/// one first) and the folder it goes to.</summary>
public sealed record ProposalSourceView(string Type, string Title, IReadOnlyList<string> Languages, string Folder);

/// <summary>A proposal for review; <c>revision</c> changes with every write the agent adds, and the approval sends it back. One on a drive
/// has no <c>notes</c> but <c>drive</c>.</summary>
public sealed record ProposalView(
    string Id, string Agent, string Vault, DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, long Revision, IReadOnlyList<ProposalNoteView> Notes, ProposalDriveView? Drive = null);

/// <summary>The version of each note the person saw (null: none, a new note); an approval applies only what was seen.</summary>
public sealed record SeenNote(string Path, string? Version);

/// <summary>What the person saw: the proposal's revision (the agent's text) and each note's version (the vault's).</summary>
public sealed record ApproveRequest(long Revision, IReadOnlyList<SeenNote> Seen);

public sealed record AgentTrustView(bool Shared, bool Owner, bool Trustable, bool Trusted, bool FellBack, int Others);

public sealed record AgentTrustRequest(bool Trusted);

public sealed record AgentTrustableRequest(bool Trustable);

/// <summary>
/// A person's side of agent proposals and trusted shares (ADR 0171): only her web session, never a key, a connection,
/// a device or a WebDAV share (must-have 1: no credential an agent holds may approve). A proposal of someone else
/// answers as one that doesn't exist.
/// </summary>
public static partial class ProposalApi
{
    public static void MapProposalApi(this IEndpointRouteBuilder app)
    {
        var api = app.MapGroup("/api").AddEndpointFilter(ApiErrors.Filter).AddEndpointFilter(DrivesApi.DriveRefusals).WithMetadata(SessionOnlyMetadata.Instance);
        api.MapGet("/proposals", ListAsync).Errors(401, 403);
        api.MapGet("/proposals/count", CountAsync).WithMetadata(BackgroundMetadata.Instance).Errors(401, 403);
        api.MapGet("/proposals/{id}", ReadAsync).Errors(401, 403, 404, 409);
        api.MapPost("/proposals/{id}/approve", ApproveAsync).Errors(400, 401, 403, 404, 409, 429, 502, 507);
        api.MapGet("/proposals/{id}/file", FileAsync).ProducesFile().Errors(401, 403, 404);
        api.MapPost("/proposals/{id}/reject", RejectAsync).Errors(401, 403, 404);
        api.MapGet("/vaults/{vault}/agent-trust", TrustAsync).Errors(401, 403, 404);
        api.MapPut("/vaults/{vault}/agent-trust", SetTrustAsync).Errors(400, 401, 403, 404);
        api.MapPut("/vaults/{vault}/agent-trust/trustable", SetTrustableAsync).Errors(400, 401, 403, 404);
    }

    private const string NoSuchProposal = "There is no such proposal waiting.";

    private const string Changed = "The agent changed this proposal since you opened it; look at it again.";

    /// <summary>The session's own open proposals, each with the session's access to its vault; those of a vault it
    /// doesn't open now (a hidden discreet vault, one she left) are left out.</summary>
    private static async Task<List<(ProposalDocument Doc, VaultAccess Access)>> OpenAsync(
        RequestCaller caller, Proposals proposals, DriveApprovals drives, CancellationToken ct)
    {
        await drives.RecoverAsync(ct);
        var opened = await caller.OpenVaultsAsync(ct);
        var docs = await proposals.OpenOfUserAsync(caller.User!.Id, ct);
        return [.. docs.Select(d => (d, opened.FirstOrDefault(a => a.Id == d.Vault))).Where(x => x.Item2 is not null).Select(x => (x.d, x.Item2!))];
    }

    private static async Task<Ok<ProposalsView>> ListAsync(RequestCaller caller, Proposals proposals, DriveApprovals drives, CancellationToken ct)
    {
        var views = new List<ProposalSummaryView>();
        foreach (var (doc, access) in await OpenAsync(caller, proposals, drives, ct))
        {
            var content = Proposals.Open(access.Vault, doc);
            views.Add(new ProposalSummaryView(
                doc.Id.ToString(), content.Agent, access.Name, [.. Paths(content).Select(p => access.ToCaller(AgentProposals.ParsePath(p)).Value)],
                Utc(doc.CreatedAt), Utc(doc.ExpiresAt), content.Drive?.Action));
        }

        return TypedResults.Ok(new ProposalsView(views));
    }

    /// <summary>What a proposal changes, as the vault stores the paths.</summary>
    internal static IEnumerable<string> Paths(ProposalContent content) => content.Drive is { } drive ? [drive.Path] : content.Notes.Select(n => n.Path);

    private static async Task<Ok<ProposalCountView>> CountAsync(RequestCaller caller, Proposals proposals, DriveApprovals drives, CancellationToken ct)
    {
        await drives.RecoverAsync(ct);
        var opened = (await caller.OpenVaultsAsync(ct)).Select(a => a.Id).ToHashSet(StringComparer.Ordinal);
        return TypedResults.Ok(new ProposalCountView((await proposals.OpenVaultsOfUserAsync(caller.User!.Id, ct)).Count(opened.Contains)));
    }

    private static async Task<(ProposalDocument Doc, VaultAccess Access, ProposalContent Content)> FindAsync(
        string id, RequestCaller caller, Proposals proposals, CancellationToken ct)
    {
        var doc = await proposals.OpenOfUserAsync(caller.User!.Id, id, ct) ?? throw ApiErrors.NotFound(NoSuchProposal);
        var access = (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Id == doc.Vault) ?? throw ApiErrors.NotFound(NoSuchProposal);
        return (doc, access, Proposals.Open(access.Vault, doc));
    }

    private static async Task<IReadOnlyList<ProposalNoteView>> NotesAsync(
        VaultAccess access, ProposalContent content, EncryptedNoteStore store, WikipediaArticles articles, ZoteroItems zotero, CancellationToken ct)
    {
        var views = new List<ProposalNoteView>();
        Func<NoteSource, bool>? holds = null, holdsWork = null;
        foreach (var note in content.Notes)
        {
            var path = access.ToCaller(AgentProposals.ParsePath(note.Path));
            var current = await store.GetAsync(path, ct);
            var stale = current is not null && note.IsStale(current);
            var blocked = note.BaseVersion is not null && current is null ? "removed"
                : note.BaseVersion is null && current is not null ? "created"
                // An external note's update was fetched for the version it was based on, and only goes onto that one.
                : note.Source is not null && stale ? "updated"
                : note.Source is { Type: NoteSources.Zotero } work && note.BaseVersion is null && (holdsWork ??= await zotero.HoldsAsync(access, ct))(work) ? "already"
                : note.Source is { Type: not NoteSources.Zotero } source && note.BaseVersion is null && (holds ??= await articles.HoldsAsync(access, ct))(source) ? "already"
                : null;
            views.Add(new ProposalNoteView(
                path.Value, note.BaseVersion is null, current?.Content, note.Content, current?.Version, stale, blocked,
                // An article's links are Wikipedia's, not the agent's: none is a link out it wrote.
                note.Source is null ? LinksOut(note.Content, current?.Content ?? "") : [], note.Message, note.Source is { } s ? SourceView(s, path) : null));
        }

        return views;
    }

    /// <summary>An article by its main language's title and its languages; a Zotero item, which has none, by its note's name.</summary>
    private static ProposalSourceView SourceView(NoteSource source, VaultPath path) =>
        source.Zotero is { } work
            ? new(source.Type, Kumbu.Core.Zotero.ZoteroNote.Name(work.HomeItem), [], Folder(path))
            : new(source.Type, source.Languages[source.Main].Title, [.. source.Languages.Keys.OrderBy(l => l == source.Main ? 0 : 1)], Folder(path));

    private static string Folder(VaultPath path) => "/" + string.Join('/', path.Segments.SkipLast(1));

    private static async Task<Ok<ProposalView>> ReadAsync(
        string id, RequestCaller caller, Proposals proposals, DriveApprovals drives, EncryptedNoteStore store, WikipediaArticles articles, ZoteroItems zotero, CancellationToken ct)
    {
        await drives.RecoverAsync(ct);
        // Approved, and its answer lost on the way to her: not what "no longer waiting" says.
        if (await proposals.StateOfUserAsync(caller.User!.Id, id, ct) is { State: ProposalStates.Applying or ProposalStates.Unknown } approved
            && (await caller.OpenVaultsAsync(ct)).Any(a => a.Id == approved.Vault))
        {
            throw new ApiException(StatusCodes.Status409Conflict, approved.State == ProposalStates.Applying
                ? "You approved this change, and it is being made now. Look again in a moment."
                : "You approved this change, but nothing tells whether the drive's server made it. Look at the file there; Kumbu² doesn't try again.", code: approved.State);
        }

        var (doc, access, content) = await FindAsync(id, caller, proposals, ct);
        return TypedResults.Ok(new ProposalView(
            doc.Id.ToString(), content.Agent, access.Name, Utc(doc.CreatedAt), Utc(doc.ExpiresAt), doc.Revision, await NotesAsync(access, content, store, articles, zotero, ct),
            content.Drive is { } drive ? await drives.ViewAsync(access, drive, ct) : null));
    }

    /// <summary>The file an agent wants to upload to a drive, for a look at it before it is approved: always a download.</summary>
    private static async Task<FileContentHttpResult> FileAsync(string id, HttpResponse response, RequestCaller caller, Proposals proposals, CancellationToken ct)
    {
        var (_, _, content) = await FindAsync(id, caller, proposals, ct);
        if (content.Drive is not { File: { } file } drive) throw ApiErrors.NotFound(NoSuchProposal);
        response.Headers.ContentDisposition = FileApi.Disposition(AgentProposals.ParsePath(drive.Path).Name, download: true);
        return TypedResults.Bytes(file, "application/octet-stream");
    }

    /// <summary>
    /// Applies the proposal's notes, in order, each as the agent's ordinary write (its writer label and reference in the
    /// vault), and only as the person saw them: a note that changed since answers 409, and nothing is applied. The person
    /// needs write access herself; the agent's never exceeded hers. An external note is written by its source, the
    /// history naming the agent as having asked (<see cref="WikipediaArticles.ApplyProposedAsync"/>); a Zotero item's PDF is
    /// fetched then with the person's own key (<see cref="ZoteroItems.ApplyProposedAsync"/>). A drive's file goes its own way
    /// (<see cref="DriveApprovals.ApproveAsync"/>).
    /// </summary>
    private static async Task<NoContent> ApproveAsync(
        string id, ApproveRequest body, RequestCaller caller, Proposals proposals, DriveApprovals drives, EncryptedNoteStore store, WikipediaArticles articles, ZoteroItems zotero,
        TimeProvider time, CancellationToken ct)
    {
        var (doc, access, content) = await FindAsync(id, caller, proposals, ct);
        if (doc.Revision != body.Revision) throw new ApiException(StatusCodes.Status409Conflict, Changed);
        if (content.Drive is not null)
        {
            await drives.ApproveAsync(access, doc, content, ct);
            return TypedResults.NoContent();
        }

        var notes = await NotesAsync(access, content, store, articles, zotero, ct);
        var seen = new Dictionary<string, string?>(StringComparer.Ordinal);
        foreach (var s in body.Seen ?? [])
        {
            if (s?.Path is not null && !seen.TryAdd(s.Path, s.Version)) throw ApiErrors.BadRequest($"{s.Path} is named twice.");
        }
        foreach (var note in notes)
        {
            if (note.Blocked is "already") throw new ApiException(StatusCodes.Status409Conflict, $"The vault got the article of {note.Path} meanwhile; this proposal can only be rejected.");
            if (note.Blocked is not null) throw new ApiException(StatusCodes.Status409Conflict, $"{note.Path} was {note.Blocked} since the agent wrote; this proposal can only be rejected.");
            if (!seen.TryGetValue(note.Path, out var version) || version != note.Version)
            {
                throw new ApiException(StatusCodes.Status409Conflict, $"{note.Path} changed since you opened this proposal; look at it again.");
            }
        }

        if (!caller.CanWrite(access.Name)) throw new ApiException(StatusCodes.Status403Forbidden, caller.ReadOnlySentence(access.Name) + ".", code: caller.ReadOnlyCode(access.Name) ?? Refusals.ReadOnly);

        // Taken first, so that two approvals at once can't both apply; the notes not reached are put back below.
        if (!await proposals.DecideAsync(doc.Id, ProposalStates.Approved, ct, user: caller.User!.Id, revision: doc.Revision))
        {
            // The agent added a write meanwhile (still open), or it was decided or expired (gone).
            throw await proposals.OpenOfUserAsync(caller.User!.Id, id, ct) is null ? ApiErrors.NotFound(NoSuchProposal) : new ApiException(StatusCodes.Status409Conflict, Changed);
        }

        var writer = new NoteWriter(store, time, new AppliedCaller(caller, content));
        // As a member's agent is named in her vault's history: not by its name.
        var askedBy = content.WriterLabel is { Length: > 0 } label ? label : "a member";
        var applied = 0;
        try
        {
            for (; applied < notes.Count; applied++)
            {
                var note = content.Notes[applied];
                var written = note.Source is { Type: NoteSources.Zotero } ? await zotero.ApplyProposedAsync(access, note, ct)
                    : note.Source is not null ? await articles.ApplyProposedAsync(access, note, askedBy, ct)
                    : !(await writer.WriteAsync(notes[applied].Path, note.Content, notes[applied].Version, ct, note.Message)).IsError;
                if (!written) break;
            }
        }
        catch
        {
            await ReopenRestAsync();
            throw;
        }

        if (applied < notes.Count)
        {
            // A write in between: what is left waits again, for another look.
            var reopened = await ReopenRestAsync();
            var waits = reopened ? "the rest waits for another look" : "the proposal expired meanwhile, and the rest is gone";
            throw new ApiException(StatusCodes.Status409Conflict, applied == 0 && reopened
                ? $"{notes[0].Path} changed just now; look at it again."
                : $"{applied} of {notes.Count} notes were applied; {notes[applied].Path} changed just now, and {waits}.");
        }

        return TypedResults.NoContent();

        // Not with the request's token: what wasn't applied isn't lost with a cancelled request.
        Task<bool> ReopenRestAsync() => proposals.ReopenAsync(doc, access.Vault, content with { Notes = [.. content.Notes.Skip(applied)] }, CancellationToken.None);
    }

    private static async Task<NoContent> RejectAsync(string id, RequestCaller caller, Proposals proposals, CancellationToken ct)
    {
        var doc = await proposals.OpenOfUserAsync(caller.User!.Id, id, ct) ?? throw ApiErrors.NotFound(NoSuchProposal);
        // As for the rest of the routes, one of a vault this session doesn't open is none; it is not opened itself, so that one
        // that can't be read any more can still go.
        if (!(await caller.OpenVaultsAsync(ct)).Any(a => a.Id == doc.Vault)) throw ApiErrors.NotFound(NoSuchProposal);
        if (!await proposals.DecideAsync(doc.Id, ProposalStates.Rejected, ct, user: caller.User!.Id)) throw ApiErrors.NotFound(NoSuchProposal);
        return TypedResults.NoContent();
    }

    private static async Task<VaultAccess> VaultAsync(string vault, RequestCaller caller, CancellationToken ct) =>
        (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == vault) ?? throw ApiErrors.NotFound($"You have no vault named {vault}.");

    private static bool IsOwner(VaultAccess access) => access.IsOwner && access.Membership is null;

    private static async Task<Ok<AgentTrustView>> TrustAsync(string vault, RequestCaller caller, VaultCatalog catalog, CancellationToken ct)
    {
        var access = await VaultAsync(vault, caller, ct);
        var state = await catalog.AgentTrustStateAsync(access.Id, caller.User!.Id, ct);
        return TypedResults.Ok(new AgentTrustView(state.Shared, IsOwner(access), state.Trustable, state.Trusted, state.FellBack, state.Others));
    }

    private static async Task<Ok<AgentTrustView>> SetTrustAsync(string vault, AgentTrustRequest body, RequestCaller caller, VaultCatalog catalog, CancellationToken ct)
    {
        var access = await VaultAsync(vault, caller, ct);
        if (body.Trusted && (await catalog.AgentTrustStateAsync(access.Id, caller.User!.Id, ct)) is { Trustable: false })
        {
            throw new ApiException(StatusCodes.Status403Forbidden, $"The owner of {vault} has every agent write there approved; trust can't be given in it.");
        }

        await catalog.SetAgentTrustAsync(access.Id, caller.User!.Id, body.Trusted, ct);
        return await TrustAsync(vault, caller, catalog, ct);
    }

    private static async Task<Ok<AgentTrustView>> SetTrustableAsync(string vault, AgentTrustableRequest body, RequestCaller caller, VaultCatalog catalog, CancellationToken ct)
    {
        var access = await VaultAsync(vault, caller, ct);
        if (!IsOwner(access)) throw new ApiException(StatusCodes.Status403Forbidden, $"Only the owner of {vault} decides whether its members may trust it.");
        await catalog.SetAgentTrustableAsync(access.Id, body.Trustable, ct);
        return await TrustAsync(vault, caller, catalog, ct);
    }

    private static DateTimeOffset Utc(DateTime at) => new(DateTime.SpecifyKind(at, DateTimeKind.Utc));

    /// <summary>Every link out of Kumbu² in <paramref name="after"/> that <paramref name="before"/> doesn't have: absolute
    /// and protocol-relative URLs, also inside an image or an HTML attribute. Data can leave through an image URL without
    /// any visible text (idea note, must-have 3), so each is listed for the person.</summary>
    internal static IReadOnlyList<string> LinksOut(string after, string before)
    {
        var had = Links(before).ToHashSet(StringComparer.Ordinal);
        return [.. Links(after).Where(l => !had.Contains(l)).Distinct(StringComparer.Ordinal)];
    }

    /// <summary>As a browser reads them: character references decoded as HTML5 does (twice, for one inside an attribute of
    /// Markdown's HTML), backslashes taken for slashes, as a browser does in an http(s) URL, and tabs and line breaks
    /// between two slashes dropped, as the URL parser drops them. Every link has its <c>//</c>, so that is where they count.</summary>
    private static IEnumerable<string> Links(string text) =>
        LinkPattern().Matches(SplitSlashes().Replace(Decoded(Decoded(text)).Replace('\\', '/'), "//")).Select(m => m.Value);

    /// <summary><paramref name="text"/> with its character references decoded: named ones from HTML5's table (with their
    /// semicolon, or the legacy ones without), numeric ones with or without it.</summary>
    private static string Decoded(string text) => CharacterReference().Replace(text, m =>
    {
        var name = m.Groups[1].Value;
        if (name[0] != '#') return AngleSharp.Html.HtmlEntityProvider.Resolver.GetSymbol(m.Groups[2].Success ? name + ";" : name) ?? m.Value;
        var hex = name[1] is 'x' or 'X';
        return int.TryParse(name.AsSpan(hex ? 2 : 1), hex ? NumberStyles.AllowHexSpecifier : NumberStyles.None, CultureInfo.InvariantCulture, out var code)
            && code is > 0 and <= 0x10FFFF and not (>= 0xD800 and <= 0xDFFF)
                ? char.ConvertFromUtf32(code)
                : "\uFFFD";
    });

    [GeneratedRegex("&(#[xX][0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]{0,31})(;)?", RegexOptions.NonBacktracking)]
    private static partial Regex CharacterReference();

    [GeneratedRegex("/[\t\r\n]+/", RegexOptions.NonBacktracking)]
    private static partial Regex SplitSlashes();

    // Without backtracking: the optional scheme is tried at every letter, which takes a backtracking engine quadratic
    // time over one long word, a note of a megabyte of letters many seconds.
    [GeneratedRegex("""(?:[a-zA-Z][a-zA-Z0-9+.\-]*:)?//[^\s<>"'`()\[\]]+""", RegexOptions.NonBacktracking)]
    private static partial Regex LinkPattern();
}

/// <summary>
/// The caller an approved proposal is applied as (ADR 0171): the person's session for every right (her level, the
/// vault's marks), the agent for whose write it is (its writer label and reference in the vault), so the history shows
/// the agent's write exactly as a trusted one.
/// </summary>
internal sealed class AppliedCaller(ICaller person, ProposalContent agent) : ICaller
{
    public string Writer => agent.Agent;

    public WriterRef Reference => agent.Reference;

    public string WriterIn(string vault) => agent.WriterLabel;

    public WriterRef ReferenceIn(string vault) => agent.Reference;

    public TimeSpan ChangesetIdle => Changeset.Idle;

    public AccessLevel? Level(string vault) => person.Level(vault);

    public bool CanWrite(string vault) => person.CanWrite(vault);

    public string? ReadOnlyCode(string vault) => person.ReadOnlyCode(vault);

    public string ReadOnlySentence(string vault) => person.ReadOnlySentence(vault);

    public string StructuralLimit(string vault) => person.StructuralLimit(vault);

    public ShellResult? Refuse(string command, VaultPath path) => person.Refuse(command, path);
}
