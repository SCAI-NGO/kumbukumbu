// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Proposals;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Proposals;

/// <summary>
/// An agent's change of a drive (writing to drives design §5): always a proposal, whatever its credential may do elsewhere, and no
/// setting changes that. One proposal holds one file. What is new, there or changed is asked of the drive's server, not of
/// the listing; nothing here writes to it (<see cref="DriveApprovals"/> does, for the person).
/// </summary>
public sealed class DriveProposals(
    RequestCaller caller, EncryptedNoteStore store, DriveWriter writer, DriveReader reader, Proposals proposals, AgentProposals links, AccountLimits limits, DriveCalls calls,
    TimeProvider time) : IDriveRemovals
{
    /// <summary>The largest file an agent uploads to a drive: it waits sealed in its proposal's one document.</summary>
    public const int MaxUploadBytes = 8 * 1024 * 1024;

    /// <summary>What the drive's owner decided about AI (Chris: Not for AI refuses every agent write there).</summary>
    internal static string NotForAi(string drive) => $"{drive} is marked Not for AI: no agent changes files there. Leave it as it is.";

    /// <summary>A file on a drive an agent asks to change. <see cref="Path"/>: as the vault stores it; <see cref="Doc"/> and
    /// <see cref="Waits"/>: the agent's open proposal for it, which the new one takes the place of.</summary>
    private sealed record Place(VaultAccess Access, string Person, VaultPath Asked, VaultPath Path, ProposalDocument? Doc, SealedDriveChange? Waits);

    /// <summary>What a change comes to: a refusal or an answer that changes nothing, or a change with what to say of it.</summary>
    private sealed record Made(ShellResult Said, SealedDriveChange? Change = null, string? Version = null);

    /// <summary><c>write</c>: a new file of text without <paramref name="version"/>, else a Markdown or Python file's whole text; null if
    /// the path is on no drive, or the caller is no agent.</summary>
    public Task<ShellResult?> WriteAsync(string pathText, string content, string? version, string? message, CancellationToken ct)
    {
        const string tool = "write";
        // A section in the path is the writer's to refuse.
        if (SectionAddress.Split(pathText).Fragment is not null) return Task.FromResult<ShellResult?>(null);
        return RunAsync(tool, pathText, async place =>
        {
            if (!place.Asked.IsNote)
            {
                if (version is null && !IsText(place.Asked)) return Refuse(tool, $"{place.Asked.Name}: write makes text files; upload any other (the upload tool)");
                if (!NoteWriter.TryMessage(message, tool, out message, out var messageError)) return new Made(messageError!);
            }

            return await TextAsync(
                tool, place, version, message, (w, v) => w.WriteAsync(place.Asked.Value, content, v, ct, message),
                before => content, ct);
        }, ct);
    }

    /// <summary><c>edit</c>: <paramref name="edit"/> on a Markdown file, <paramref name="append"/> added to a Python file; null as for
    /// <see cref="WriteAsync"/>, and for what no drive's file takes, which the writer refuses.</summary>
    public Task<ShellResult?> EditAsync(
        string pathText, string version, string? append, string? message, Func<NoteWriter, string, Task<ShellResult>> edit, CancellationToken ct)
    {
        const string tool = "edit";
        var (filePath, fragment) = SectionAddress.Split(pathText);
        var note = VaultPath.TryParse(filePath, out var path) && path.IsNote;
        if (!note && (append is null || fragment is not null)) return Task.FromResult<ShellResult?>(null);
        return RunAsync(tool, filePath, async place =>
        {
            if (!note && !NoteWriter.TryMessage(message, tool, out message, out var messageError)) return new Made(messageError!);
            return await TextAsync(
                tool, place, version, message, (w, v) => edit(w, v!),
                before => before + (before!.Length > 0 && before[^1] != '\n' ? "\n" : "") + append + (append!.EndsWith('\n') ? "" : "\n"), ct);
        }, ct);
    }

    /// <summary><c>rm</c>: asks to delete the file. It takes the place of a change of it that waits.</summary>
    public Task<ShellResult?> ProposeAsync(VaultPath path, CancellationToken ct) => RunAsync("rm", path.Value, async place =>
    {
        var listing = place.Access.Vault.Drive!.Listing;
        if (!listing.Files.ContainsKey(place.Path) && listing.Folders.Contains(place.Path)) return Refuse("rm", $"{path.Value} is a folder: a drive's folders stay; only files are removed, one by one");
        if (place is { Doc: { } waits, Waits.Action: DriveAction.Create })
        {
            return Refuse("rm", $"{path.Value} isn't on the drive yet: withdraw your proposal instead (sh untrusted rm {waits.Id})");
        }

        var state = await writer.LookAsync(place.Access.Vault, place.Person, place.Path, create: false, ct);
        if (state!.StrongETag is not { } etag) throw WebDavClient.NotWritable();
        return new Made(
            ShellResult.Ok($"delete {path.Value}"), new SealedDriveChange(DriveAction.Delete, place.Path.Value, etag, null, null, null, null, state.Size, state.Modified, null));
    }, ct);

    /// <summary>Whether <c>upload</c> may hand out a URL for the path: a refusal, or null; <paramref name="drive"/>: whether it is on one.</summary>
    public async Task<(bool Drive, ShellResult? Refusal)> CheckUploadAsync(VaultPath path, string? version, CancellationToken ct)
    {
        var asked = await RunAsync("upload", path.Value, async place =>
        {
            if (version is not null) return Refuse("upload", $"{path.Name}: Kumbu² never uploads onto a file on a drive; leave version out, and give a name that is free");
            await writer.LookAsync(place.Access.Vault, place.Person, place.Path, create: true, ct);
            return new Made(ShellResult.Ok(""));
        }, ct);
        return (asked is not null, asked is { IsError: true } ? asked : null);
    }

    /// <summary>A new file's bytes, sent to the URL of an <c>upload</c>.</summary>
    public Task<ShellResult?> UploadAsync(VaultPath path, byte[] bytes, CancellationToken ct) => RunAsync("upload", path.Value, async place =>
    {
        await writer.LookAsync(place.Access.Vault, place.Person, place.Path, create: true, ct);
        return new Made(
            ShellResult.Ok($"upload {path.Value} ({FileTooLargeException.Shown(bytes.Length)})"),
            new SealedDriveChange(DriveAction.Create, place.Path.Value, null, null, null, null, bytes, bytes.Length, null, null));
    }, ct);

    private static Made Refuse(string tool, string sentence) => new(ShellResult.Error($"{tool}: {sentence}") with { Kind = ShellErrorKind.Refused });

    private static Made Conflict(string tool, string sentence) => new(ShellResult.Error($"{tool}: {sentence}") with { Kind = ShellErrorKind.Conflict });

    /// <summary>A name <c>write</c> makes: the text types Kumbu² knows, and an SVG.</summary>
    private static bool IsText(VaultPath path) => AttachmentFormat.IsDataName(path.Name) || path.Name.EndsWith(".svg", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// A text's change. <paramref name="note"/> runs the writer's own <c>write</c> or <c>edit</c> of a Markdown file, with all it
    /// checks, against the file as read now or as the agent's open proposal has it; <paramref name="other"/> gives any other
    /// text file's new text from the one before (null: a new file).
    /// </summary>
    private async Task<Made> TextAsync(
        string tool, Place place, string? version, string? message, Func<NoteWriter, string?, Task<ShellResult>> note, Func<string?, string> other, CancellationToken ct)
    {
        var path = place.Asked.Value;
        var waits = place.Waits;
        var continues = waits?.After is { } after && version == VersionToken.Of(after);
        var create = version is null || (waits is { Action: DriveAction.Create } && continues);
        string? text = null;
        DriveTextVersion? based = null;
        DateTimeOffset? modified = null;
        if (create)
        {
            await writer.LookAsync(place.Access.Vault, place.Person, place.Path, create: true, ct);
            if (waits is { Action: DriveAction.Create } && !continues)
            {
                return Conflict(tool, $"{path} waits in your proposal {place.Doc!.Id} already. {Continue(waits)}Or withdraw it first (sh untrusted rm {place.Doc.Id})");
            }
        }
        else
        {
            // Whether it may be changed at all comes before the read: the reader asks nothing of that.
            await writer.LookAsync(place.Access.Vault, place.Person, place.Path, create: false, ct);
            var (read, now, file) = await reader.ReadForChangeAsync(place.Access.Vault, place.Path, ct);
            (text, based, modified) = (read, now, file.Modified);
            // As cat gave it: the text as its server has it.
            var raw = now.CrLf ? read.Replace("\n", "\r\n", StringComparison.Ordinal) : read;
            var current = version == VersionToken.Of(raw);
            var stale = waits is not null && waits.ETag != now.ETag;
            if (continues && stale) return Conflict(tool, $"{path} has changed on its server since your proposal {place.Doc!.Id}, which can't be approved any more: cat it again and propose the change anew");
            if (current && !continues && !stale && waits is { Action: DriveAction.Replace })
            {
                return Conflict(tool, $"a change of {path} waits in your proposal {place.Doc!.Id} already. {Continue(waits)}Or withdraw it first (sh untrusted rm {place.Doc.Id})");
            }

            if (!current && !continues) return Conflict(tool, $"{path} has changed since version {version}; cat it again and redo the change");
        }

        string next;
        string said;
        if (place.Asked.IsNote)
        {
            var seen = text is null ? null : new StoredNote(place.Asked, text, 1, "", (modified ?? time.GetUtcNow()).UtcDateTime, []);
            var overlay = new ProposalStore(
                store, continues ? [new ProposedNote(place.Asked, seen?.Version, text, waits!.After!, waits.Message)] : [], new DriveFileSeen(place.Asked, seen));
            var result = await note(new NoteWriter(overlay, time, new ProposingCaller(caller)), continues ? version : seen?.Version);
            if (result.IsError || !overlay.Changed) return new Made(result);
            var written = overlay.Notes.Single(n => n.Path == place.Asked);
            (next, message, said) = (written.Content, written.Message, result.Output);
        }
        else
        {
            next = other(continues ? waits!.After : text);
            // Line ends as for a note where the file is one Kumbu² changes again; any other new file as given.
            if (DriveText.IsEditable(path)) next = next.Replace("\r\n", "\n", StringComparison.Ordinal);
            if (next.Contains('\0')) return Refuse(tool, $"{place.Asked.Name} contains a NUL byte; {tool} makes text only");
            said = $"{(text is null ? "created" : tool == "edit" ? "appended to" : "wrote")} {path} ({Lines.Count(next)})";
        }

        // Shown in one line and written as two, or the other way round: what is approved is what was seen.
        if (next.Replace("\r\n", "\n", StringComparison.Ordinal).Contains('\r')) return Refuse(tool, $"{place.Asked.Name} contains a carriage return that ends no line; use \\n line ends");

        // The size and the characters as they would be sent.
        if (DriveText.Bytes(next, based ?? new DriveTextVersion("", [], false, false)).Length > NoteWriter.MaxBytes) return Refuse(tool, $"{path} would be larger than the 1 MB a text on a drive may have; nothing was proposed");
        if (next == text) return new Made(ShellResult.Ok($"{path} is unchanged: this is its text on the server now; nothing was proposed{(continues ? $". Your earlier proposal still waits; withdraw it with sh untrusted rm {place.Doc!.Id}" : "")}"));
        return new Made(
            ShellResult.Ok(said),
            new SealedDriveChange(text is null ? DriveAction.Create : DriveAction.Replace, place.Path.Value, based?.ETag, based, text, next, null, null, modified, message), VersionToken.Of(next));

        static string Continue(SealedDriveChange waits) => waits.After is { } after ? $"To change that text, continue from version {VersionToken.Of(after)}. " : "";
    }

    /// <summary>Runs <paramref name="make"/> for a path on a drive, and stores its change as the agent's one open proposal for the file.</summary>
    private async Task<ShellResult?> RunAsync(string tool, string pathText, Func<Place, Task<Made>> make, CancellationToken ct)
    {
        if (!caller.IsAgent || AgentProposals.CredentialOf(caller) is not { } credential || caller.User is not { } person) return null;
        if (!VaultPath.TryParse(pathText, out var path) || path.Segments.Count < 2) return null;
        if ((caller.Credential as IRightsCredential)?.Access(path.Segments[0]) is not { Vault.Kind: VaultKinds.WebDav } access) return null;
        if (((ICaller)caller).Refuse(tool, path) is { } refused) return refused with { Kind = ShellErrorKind.Refused };
        if (access.Vault.NotForAi) return ShellResult.Error($"{tool}: {NotForAi(access.Name)}") with { Kind = ShellErrorKind.Refused };
        if (access.Vault.Drive is null) return null;
        var stored = access.ToVault(path);
        try
        {
            using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
            // Two calls of one agent at once: the later one finds the proposal changed and runs again on it. Two first ones for
            // one file may make two; the second to be approved then finds the file changed, and is refused.
            for (var attempt = 0; ; attempt++)
            {
                var pending = await proposals.OfFileAsync(credential, access.Vault, stored, ct);
                var doc = pending?.Doc;
                var made = await make(new Place(access, person.Id, path, stored, doc, pending?.Change));
                if (made.Change is not { } change) return made.Said;
                if (doc is null && await proposals.OpenCountAsync(credential, ct) >= Proposals.MaxOpen)
                {
                    return ShellResult.Error($"{tool}: you have {Proposals.MaxOpen} proposals waiting already: ask your user to look at them first (sh untrusted ls)") with { Kind = ShellErrorKind.Refused };
                }

                var reference = caller.ReferenceIn(access.Name);
                var content = new ProposalContent(caller.Writer, caller.WriterIn(access.Name), reference.Owner, reference.Kind, reference.Id, reference.Writer, [], change);
                var size = Proposals.Serialised(content).Length;
                if (size > Proposals.MaxBytes) return ShellResult.Error($"{tool}: this is more than a proposal holds") with { Kind = ShellErrorKind.Refused };
                if (!await proposals.WithinPersonAsync(person.Id, doc, size, ct)) return ShellResult.Error($"{tool}: {Proposals.PersonFull}") with { Kind = ShellErrorKind.Refused };
                try
                {
                    var saved = await proposals.SaveAsync(doc, person.Id, credential, access.Vault, content, ct);
                    return Answer(made, saved, path, access);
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
        catch (DriveException e)
        {
            return ShellResult.Error($"{tool}: {path.Value}: {Sentence(e)}") with
            {
                Code = e.Code,
                Kind = e.Code switch
                {
                    DriveException.Unreachable or DriveException.Timeout => ShellErrorKind.Unavailable,
                    DriveException.Gone or DriveException.NoFolder => ShellErrorKind.NotFound,
                    DriveException.Exists or DriveException.Changed => ShellErrorKind.Conflict,
                    _ => ShellErrorKind.Refused,
                },
            };
        }
        catch (ApiException e)
        {
            return ShellResult.Error($"{tool}: {e.Message}") with { Kind = ShellErrorKind.Unavailable };
        }
    }

    private static string Sentence(DriveException e) => e.Code switch
    {
        DriveException.Exists => "a file of this name is there already. To change a .md or .py file, cat it and pass its version; Kumbu² never puts a new file onto an existing one",
        DriveException.WritingOff => $"{e.Message} An agent changes nothing here until your user does; don't ask for it unless they want the change",
        _ => e.Message,
    };

    private ShellResult Answer(Made made, ProposalDocument doc, VaultPath path, VaultAccess access)
    {
        var id = doc.Id.ToString();
        var lines = new List<string>
        {
            $"proposed: {made.Said.Output}",
            $"Nothing is changed yet: every change of {access.Name}, a drive, waits for your user's approval in Kumbu² (proposal {id}, 1 file).",
            $"Tell your user; they approve or reject it here: {links.Link(id)}",
        };
        if (made.Version is { } version) lines.Add($"Your next write or edit of {path.Value} continues from version {version}; cat still shows the file as it is on its server.");
        lines.Add("Once the file changes on its server, this proposal can't be approved any more. sh untrusted ls shows where your proposals stand.");
        return ShellResult.Ok(string.Join('\n', lines));
    }
}
