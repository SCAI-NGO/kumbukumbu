// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Proposals;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.OAuth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Proposals;

/// <summary>
/// An agent's <c>write</c> or <c>edit</c> of a note in a place that needs a person's approval (ADR 0171): run again
/// against the agent's open proposal there instead of the vault, with every check of a normal write, and answered with
/// what waits and where the person approves it.
/// </summary>
public sealed class AgentProposals(
    RequestCaller caller, EncryptedNoteStore store, Proposals proposals, TimeProvider time, IHttpContextAccessor http, IOptions<KumbuOptions> options)
{
    /// <summary>The credential an agent's proposals belong to: its key or its connection.</summary>
    internal static string? CredentialOf(RequestCaller caller) => caller.Credential switch
    {
        ApiKeyCredential { Device: false } key => $"key:{key.KeyId}",
        ConnectionCredential connection => $"connection:{connection.ConnectionId}",
        _ => null,
    };

    /// <summary>The link to a proposal in the web app; it authorises nothing (ADR 0171, must-have 1).</summary>
    internal string Link(string id) =>
        (http.HttpContext is { } context ? OAuthUrls.Origin(context, options.Value.PublicUrl) : options.Value.PublicUrl?.TrimEnd('/') ?? "") + $"/me/proposals/{id}";

    /// <summary>
    /// <paramref name="refused"/>, the answer of <paramref name="write"/> run as usual, if it isn't a refusal for want of
    /// approval; else <paramref name="write"/> run against the proposal. Only a note's write becomes a proposal.
    /// </summary>
    public async Task<ShellResult> ProposeAsync(string tool, string pathText, ShellResult refused, Func<NoteWriter, Task<ShellResult>> write, CancellationToken ct)
    {
        if (refused.Code != Refusals.NeedsApproval || !caller.IsAgent || CredentialOf(caller) is not { } credential) return refused;
        if (!VaultPath.TryParse(SectionAddress.Split(pathText).Path, out var path) || path.Vault is not { } vaultName) return refused;
        if (!path.IsNote)
        {
            return refused with { Output = refused.Output + $". A file's change can't be proposed yet, only a note's ({tool} of a .md note)" };
        }

        if ((caller.Credential as IRightsCredential)?.Access(vaultName) is not { } access) return refused;
        await store.RequireProposableAsync(path, ct);
        var person = VaultCatalog.PersonOf(access) ?? caller.User?.Id;
        if (person is null) return refused;

        // Two writes of one agent at once: the later one finds the proposal changed and runs again on it.
        for (var attempt = 0; ; attempt++)
        {
            var doc = await proposals.JoinableAsync(credential, access.Id, ct);
            if (doc is null && await proposals.OpenCountAsync(credential, ct) >= Proposals.MaxOpen)
            {
                return refused with { Output = refused.Output + $". You have {Proposals.MaxOpen} proposals waiting already: ask your user to look at them first (sh untrusted ls)" };
            }

            var content = doc is null ? null : Proposals.Open(access.Vault, doc);

            // An external note waiting here is the source's text, as one in the vault is: never the agent's to change.
            if (content?.Notes.FirstOrDefault(n => n.Source is not null && n.Path == access.ToVault(path).Value) is { Source: { } waiting })
            {
                var name = NoteSources.Name(waiting.Type);
                return ShellResult.Error($"{tool}: {path.Value} is a {name} article waiting for your user's approval: its text comes from {name}. Write a note of your own about it beside it.")
                    with { Kind = ShellErrorKind.Refused, Code = Refusals.SourceText };
            }

            var overlay = new ProposalStore(store, content?.Notes.Select(n => Note(access, n)) ?? []);
            var result = await write(new NoteWriter(overlay, time, new ProposingCaller(caller)));
            if (result.IsError || !overlay.Changed) return result;
            if (overlay.Notes.Count > Proposals.MaxNotes)
            {
                return refused with { Output = refused.Output + $". One proposal holds at most {Proposals.MaxNotes} notes: ask your user to look at this one first (sh untrusted ls)" };
            }

            var reference = caller.ReferenceIn(vaultName);
            var next = new ProposalContent(
                caller.Writer, caller.WriterIn(vaultName), reference.Owner, reference.Kind, reference.Id, reference.Writer,
                [.. overlay.Notes.Select(n => Sealed(access.ToVault(n.Path).Value, n, content))]);
            var size = Proposals.Serialised(next).Length;
            if (size > Proposals.MaxBytes)
            {
                return refused with { Output = refused.Output + ". This is more than your proposal can hold beside what waits there: ask your user to look at it first (sh untrusted ls)" };
            }

            if (!await proposals.WithinPersonAsync(person, doc, size, ct)) return refused with { Output = refused.Output + ". " + Proposals.PersonFull };

            try
            {
                var saved = await proposals.SaveAsync(doc, person, credential, access.Vault, next, ct);
                return Answer(result, saved, vaultName, path);
            }
            catch (ProposalConflictException) when (attempt < 2)
            {
            }
            catch (ProposalConflictException)
            {
                return ShellResult.Error($"{tool}: your proposal changed while this ran; run it again") with { Kind = ShellErrorKind.Conflict };
            }
        }
    }

    /// <summary>A note of the overlay as sealed, an external note waiting there with its source as it was.</summary>
    private static SealedProposalNote Sealed(string path, ProposedNote note, ProposalContent? before)
    {
        var waiting = before?.Notes.FirstOrDefault(n => n.Path == path);
        return new(path, note.BaseVersion, note.BaseContent, note.Content, note.Message, waiting?.Source, waiting?.BaseFull);
    }

    /// <summary>The notes of the agent's open proposal for the vault that a change of it joins now; none if one would start.</summary>
    internal static async Task<IReadOnlyList<SealedProposalNote>> PendingAsync(Proposals proposals, RequestCaller caller, VaultAccess access, CancellationToken ct) =>
        CredentialOf(caller) is { } credential && await proposals.JoinableAsync(credential, access.Id, ct) is { } doc ? Proposals.Open(access.Vault, doc).Notes : [];

    /// <summary>
    /// An external note an agent added or updated where its change needs approval (external notes design §7): fetched
    /// already, and put into the agent's open proposal for the vault, in place of what that held at its path.
    /// <paramref name="refuse"/> sees the proposal's notes as they are when it is saved, and may refuse. Gives the
    /// proposal's id, or why it can't wait there.
    /// </summary>
    internal static async Task<(string? Id, string? Refusal)> ProposeSourceAsync(
        Proposals proposals, RequestCaller caller, VaultAccess access, SealedProposalNote note, Func<IReadOnlyList<SealedProposalNote>, string?> refuse, CancellationToken ct)
    {
        if (CredentialOf(caller) is not { } credential || (VaultCatalog.PersonOf(access) ?? caller.User?.Id) is not { } person)
        {
            throw new InvalidOperationException("Only an agent's change waits as a proposal");
        }

        for (var attempt = 0; ; attempt++)
        {
            var doc = await proposals.JoinableAsync(credential, access.Id, ct);
            if (doc is null && await proposals.OpenCountAsync(credential, ct) >= Proposals.MaxOpen)
            {
                return (null, $"You have {Proposals.MaxOpen} proposals waiting already: ask your user to look at them first (sh untrusted ls).");
            }

            var notes = doc is null ? [] : Proposals.Open(access.Vault, doc).Notes;
            if (refuse(notes) is { } refusal) return (null, refusal);
            List<SealedProposalNote> next = [.. notes.Where(n => n.Path != note.Path), note];
            if (next.Count > Proposals.MaxNotes)
            {
                return (null, $"One proposal holds at most {Proposals.MaxNotes} notes: ask your user to look at this one first (sh untrusted ls).");
            }

            var reference = caller.ReferenceIn(access.Name);
            var content = new ProposalContent(caller.Writer, caller.WriterIn(access.Name), reference.Owner, reference.Kind, reference.Id, reference.Writer, next);
            var size = Proposals.Serialised(content).Length;
            if (size > Proposals.MaxBytes)
            {
                return (null, "This is more than your proposal can hold beside what waits there: ask your user to look at it first (sh untrusted ls).");
            }

            if (!await proposals.WithinPersonAsync(person, doc, size, ct)) return (null, Proposals.PersonFull + ".");

            try
            {
                return ((await proposals.SaveAsync(doc, person, credential, access.Vault, content, ct)).Id.ToString(), null);
            }
            catch (ProposalConflictException) when (attempt < 2)
            {
            }
            catch (ProposalConflictException)
            {
                return (null, "Your proposal changed while this ran; run it again.");
            }
        }
    }

    private static ProposedNote Note(VaultAccess access, SealedProposalNote note) =>
        new(access.ToCaller(ParsePath(note.Path)), note.BaseVersion, note.BaseContent, note.Content, note.Message);

    /// <summary>A path a proposal sealed; it was a valid path when sealed, so one that doesn't parse is damage.</summary>
    internal static VaultPath ParsePath(string sealedPath) =>
        VaultPath.TryParse(sealedPath, out var path) ? path : throw new InvalidOperationException("A proposal's sealed path doesn't parse");

    private ShellResult Answer(ShellResult written, ProposalDocument doc, string vault, VaultPath path)
    {
        var version = written.Version?.Token;
        var notes = doc.Notes == 1 ? "1 note" : $"{doc.Notes} notes";
        var lines = new List<string>
        {
            $"proposed: {written.Output}",
            $"Nothing is written yet: {vault} is shared or holds skills, so this change waits for your user's approval in Kumbu² (proposal {doc.Id}, {notes}).",
            $"Tell your user; they approve or reject it here: {Link(doc.Id.ToString())}",
        };
        if (version is not null)
        {
            lines.Add($"Your next write or edit of {path.Value} continues from version {version}; cat still shows the note as it is now.");
        }

        lines.Add("sh untrusted ls shows where your proposals stand.");
        return ShellResult.Ok(string.Join('\n', lines));
    }
}
