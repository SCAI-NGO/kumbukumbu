// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Paths;
using Kumbu.Server.Api;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Proposals;

/// <summary>
/// A proposal's change of a drive's file, for review: the server it is on (<c>host</c>), its <c>folder</c> (the drive's name first) and
/// <c>name</c>; <c>action</c>: <c>create</c>, <c>replace</c> or <c>delete</c>; its text <c>before</c> and <c>after</c>; <c>file</c>, for an upload,
/// whose bytes are a download with their <c>sha256</c>, and its <c>after</c> only what is text in them; for a deletion <c>size</c> and <c>modified</c> as they are; <c>links</c>, every link out of Kumbu² the
/// text gains; <c>shrinks</c>: <c>emptied</c>, or <c>halved</c> where less than half of the text would be left; <c>keptUntil</c>: until when
/// Kumbu² would keep what is there now; <c>blocked</c>: why it can't be approved, as a sentence, with <c>stale</c> where it never can be
/// again, only rejected.
/// </summary>
public sealed record ProposalDriveView(
    string Host, string Folder, string Name, string Action, string? Before, string? After, bool File, long? Size, DateTimeOffset? Modified, IReadOnlyList<string> Links,
    string? Message, string? Shrinks, DateTimeOffset? KeptUntil, string? Blocked, bool Stale, string? Sha256);

/// <summary>
/// The person's side of an agent's change of a drive (writing to drives design §4, §5): what it would do, asked of the server now,
/// and the approval, which writes through <see cref="DriveWriter"/> with the version the agent based it on and no other.
/// </summary>
public sealed class DriveApprovals(
    RequestCaller caller, Proposals proposals, DriveWriter writer, DriveRecord record, KeptVersions versions, AccountLimits limits, DriveCalls calls, TimeProvider time)
{
    private DriveOwner Owner => new(caller.User!.Id, caller.UserKey!);

    /// <summary>Brings the proposals a restart left in the middle of an approval to an end (§4, "A proposal while it is applied").</summary>
    public Task RecoverAsync(CancellationToken ct) => proposals.RecoverAsync(caller.User!.Id, record.BegunAsync, ct);

    public async Task<ProposalDriveView> ViewAsync(VaultAccess access, SealedDriveChange change, CancellationToken ct)
    {
        var stored = AgentProposals.ParsePath(change.Path);
        var path = access.ToCaller(stored);
        DavEntry? now = null;
        string? blocked = null;
        var stale = false;
        if (Refusal(access, path) is { } refusal)
        {
            blocked = refusal.Message;
        }
        else
        {
            try
            {
                using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
                now = await writer.LookAsync(access.Vault, access.Vault.Owner!, stored, change.Action == DriveAction.Create, ct);
                stale = change.Action != DriveAction.Create && now?.StrongETag != change.ETag;
                if (stale) blocked = "The file has changed on its server since the agent read it, so this proposal can only be rejected.";
            }
            catch (DriveException e)
            {
                stale = e.Code is DriveException.Exists or DriveException.Gone;
                blocked = e.Code switch
                {
                    DriveException.Exists => "A file of this name is there by now, and Kumbu² never puts a new one onto it. This proposal can only be rejected.",
                    DriveException.Gone => "The file is no longer on the server, so this proposal can only be rejected.",
                    _ => e.Message,
                };
            }
            catch (ApiException e)
            {
                blocked = e.Message;
            }
        }

        var segments = path.Segments;
        var after = change.After ?? TextOf(change.File);
        return new ProposalDriveView(
            access.Vault.Drive?.Host ?? "", "/" + string.Join('/', segments.SkipLast(1)), path.Name, change.Action, change.Before, after, change.File is not null,
            change.Action == DriveAction.Replace ? null : change.File?.Length ?? change.Size ?? (change.After is { } text ? Encoding.UTF8.GetByteCount(text) : null),
            change.Action == DriveAction.Delete ? change.Modified : null,
            after is null ? [] : ProposalApi.LinksOut(after, change.Before ?? ""), change.Message, Shrinks(change),
            change.Action == DriveAction.Create ? null : time.GetUtcNow() + TimeSpan.FromDays(await versions.DaysAsync(caller.User!.Id, ct)), blocked, stale,
            change.File is null ? null : Convert.ToHexStringLower(SHA256.HashData(change.File)));
    }

    /// <summary>A change that takes most of a file away is named above its text: a long diff hides it.</summary>
    internal static string? Shrinks(SealedDriveChange change) =>
        change is not { Before: { } before, After: { } after } || Visible(before) == 0 ? null
        : Visible(after) == 0 ? "emptied"
        : Visible(after) < Visible(before) / 2.0 ? "halved" : null;

    /// <summary>The characters one sees: blank lines and invisible ones don't fill up what was taken away.</summary>
    private static int Visible(string text) =>
        text.EnumerateRunes().Count(r => !Rune.IsWhiteSpace(r) && Rune.GetUnicodeCategory(r) is not (UnicodeCategory.Control or UnicodeCategory.Format)
            // Drawn as nothing though no format character: fillers, joiners, variation selectors, tags.
            && r.Value is not (0x034F or 0x115F or 0x1160 or 0x2065 or 0x1D159 or 0x13441 or 0x17B4 or 0x17B5 or (>= 0x180B and <= 0x180F) or 0x2800 or 0x3164 or (>= 0xFE00 and <= 0xFE0F) or 0xFFA0 or (>= 0xFFF0 and <= 0xFFF8) or (>= 0xE0000 and <= 0xE0FFF)));

    private static readonly UTF8Encoding Strict = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    /// <summary>An uploaded file's text, if it is one, whatever its name: its links and lines are looked at as those of a written one.</summary>
    internal static string? TextOf(byte[]? file)
    {
        if (file is null || file.Length > Core.Notes.NoteWriter.MaxBytes || file.AsSpan().Contains((byte)0)) return null;
        try
        {
            return Strict.GetString(file);
        }
        catch (DecoderFallbackException)
        {
            return null;
        }
    }

    /// <summary>What refuses an agent's change here whatever the server says: asked when proposed, and again now.</summary>
    private ApiException? Refusal(VaultAccess access, VaultPath path)
    {
        if (access.Vault.NotForAi) return new ApiException(StatusCodes.Status403Forbidden, $"{access.Name} is marked Not for AI, so no agent's change is made there. Lift the mark, or reject this proposal.");
        return ((Core.Notes.ICaller)caller).Refuse("write", path) is { } refused ? NoteApi.Refused(refused) : null;
    }

    /// <summary>Writes the change to the drive, for the person. A write that wasn't made leaves the proposal waiting; one nobody
    /// knows of ends it, and is never tried again.</summary>
    public async Task ApproveAsync(VaultAccess access, ProposalDocument doc, ProposalContent content, CancellationToken ct)
    {
        var change = content.Drive!;
        var path = AgentProposals.ParsePath(change.Path);
        var v = access.Vault;
        if (Refusal(access, access.ToCaller(path)) is { } refusal) throw refusal;
        using var turn = await DrivesApi.ReachAsync(caller, limits, calls, ct);
        var attempt = await proposals.BeginApplyingAsync(doc.Id, caller.User!.Id, doc.Revision, ct)
            ?? throw new ApiException(StatusCodes.Status409Conflict, "This proposal was changed or decided since you opened it; look at it again.");
        // Until something is known: a crash here is told apart by the record.
        var state = ProposalStates.Open;
        try
        {
            var job = new DriveJob(v, Owner, content.Agent, caller.User.Username, attempt, async (session, token) =>
            {
                // The mark may have come while the file was being kept.
                if (v.NotForAi) throw new DriveException(DriveException.WritingOff, DriveProposals.NotForAi(v.Shown));
                await proposals.HoldAsync(session, doc.Id, attempt, token);
            });
            await WriteAsync(job, path, change, ct);
            state = ProposalStates.Approved;
        }
        catch (DriveException e)
        {
            state = e.Code == DriveException.Unknown ? ProposalStates.Unknown : ProposalStates.Open;
            throw;
        }
        catch
        {
            // Nothing says how far it came, but the record: without an entry nothing was sent. If even that can't be asked, it isn't
            // offered again.
            state = ProposalStates.Unknown;
            if (!await record.BegunAsync(attempt, CancellationToken.None)) state = ProposalStates.Open;
            throw;
        }
        finally
        {
            await proposals.EndApplyingAsync(doc.Id, attempt, state);
        }
    }

    private async Task WriteAsync(DriveJob job, VaultPath path, SealedDriveChange change, CancellationToken ct)
    {
        switch (change)
        {
            case { Action: DriveAction.Create, File: var file, After: var text }:
                // The line ends as they were shown: only a file Kumbu² changes again has had them made one kind (`DriveProposals`).
                var bytes = file ?? Encoding.UTF8.GetBytes(text!);
                await writer.CreateAsync(job, path, new MemoryStream(bytes), bytes.Length, ct);
                break;
            case { Action: DriveAction.Replace, Based: { } based, After: { } after }:
                await writer.ReplaceAsync(job, path, based, after, ct);
                break;
            case { Action: DriveAction.Delete, ETag: { } etag }:
                await writer.DeleteAsync(job, path, etag, ct);
                break;
            default:
                throw new InvalidOperationException("A drive's proposal names no change");
        }
    }
}
