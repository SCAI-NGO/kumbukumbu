// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Server.Vaults;
using Kumbu.Server.Wikipedia;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace Kumbu.Server.Drives;

/// <summary>Who writes to which drive. <see cref="Agent"/>: the agent that asked for it, null for the person;
/// <see cref="ApprovedBy"/>: who approved an agent's; <see cref="Attempt"/> and <see cref="Alongside"/>: the approved proposal's (see
/// <see cref="DriveRecord.BeginAsync"/>).</summary>
public sealed record DriveJob(
    UnlockedVault Drive, DriveOwner Owner, string? Agent = null, string? ApprovedBy = null, string? Attempt = null,
    Func<IClientSessionHandle, CancellationToken, Task>? Alongside = null);

/// <summary>A write that was made: the file as it is on the server now (null: deleted), and the kept version of what was there.</summary>
public sealed record DriveWritten(DriveFile? File, string? Version);

/// <summary>
/// The only code that changes a drive (writing to drives design §3, ADR 0209). A replacement or deletion checks that the file is
/// still the one it was meant for, keeps that file, enters the write in the record as unknown, and only then sends it,
/// with the ETag of what it kept; a new file goes with <c>If-None-Match: *</c>. Then it looks what became of it. A write
/// that wasn't made is a <see cref="DriveException"/>; <see cref="DriveException.Unknown"/> says that nothing tells, and is
/// never tried again. Once a write is sent, the caller's leaving stops nothing: its outcome is found out and entered.
/// The log names the drive's id and the outcome, never a file.
/// </summary>
public sealed class DriveWriter(
    DriveStore store, WebDavClient client, KeptVersions versions, DriveRecord record, DriveReader reader, MountPolicy mounts, IOptions<KumbuOptions> options, TimeProvider time,
    ILogger<DriveWriter> log)
{
    /// <summary>A passed check of the server's conditions holds this long (§6).</summary>
    public static readonly TimeSpan CheckHolds = TimeSpan.FromHours(24);

    /// <summary>Test files the settings name at most: with so many still on the server, no check makes another.</summary>
    private const int MaxLeft = 20;

    // One write or check at a time per drive.
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _turns = new(StringComparer.Ordinal);

    // Drives whose server was caught at something, but whose switch couldn't be stored as off yet: at what.
    private readonly ConcurrentDictionary<string, string> _stopped = new(StringComparer.Ordinal);

    private long MaxFileBytes => options.Value.Vaults.MaxFileBytes;

    /// <summary>Lets Kumbu² change files on the drive, once its server passed the check, or stops it at once.</summary>
    public async Task<DriveWriting> AllowAsync(UnlockedVault v, DriveOwner owner, bool allow, CancellationToken ct)
    {
        if (!allow)
        {
            await store.ChangeWritingAsync(v, w => w with { Allowed = false, SwitchedOff = w.SwitchedOff + 1 }, ct);
            return (await store.SettingsAsync(v, ct)).Writing;
        }

        await RequireServerAllowsAsync(v, owner.UserId, ct);
        using var open = store.KeepOpen(v);
        // Before the turn, which may take long to come: a switching off meanwhile is the later wish.
        var off = (await store.SettingsAsync(v, ct)).Writing.SwitchedOff;
        using var turn = await TurnAsync(v, ct);
        var settings = await store.SettingsAsync(v, ct);
        var check = await CheckAsync(v, owner.UserId, settings, await client.VersionAsync(settings.Address, Credentials(settings), ct), w => w.SwitchedOff == off, ct);
        if (check.Failed is null)
        {
            await store.ChangeWritingAsync(v, w => w.SwitchedOff == off ? w with { Allowed = true } : w, ct, Credentials(settings));
            _stopped.TryRemove(v.Id, out _);
        }

        return (await store.SettingsAsync(v, ct)).Writing;
    }

    /// <summary>What a write to <paramref name="path"/> would meet now, for the drive's owner <paramref name="owner"/>; nothing is written.
    /// A new file (<paramref name="create"/>): null, once its folder is there and its name is free. Otherwise the file as its server
    /// has it. Refuses as the write itself would, but for the check of the server's conditions.</summary>
    public async Task<DavEntry?> LookAsync(UnlockedVault v, string owner, VaultPath path, bool create, CancellationToken ct)
    {
        using var open = store.KeepOpen(v);
        await RequireServerAllowsAsync(v, owner, ct);
        var settings = await store.SettingsAsync(v, ct);
        RequireOn(settings);
        if (create)
        {
            await NewFileAsync(v, settings, path, ct);
            return null;
        }

        if (v.Drive!.Listing.Files.GetValueOrDefault(path)?.Path is not { } target) throw GoneNow();
        RequirePicked(settings, target);
        return await client.StateAsync(settings.Address, Credentials(settings), target, ct) is { IsFolder: false } state ? state : throw GoneNow();
    }

    /// <summary>Puts a new file of <paramref name="length"/> bytes at <paramref name="path"/>, never onto an existing one.</summary>
    public Task<DriveWritten> CreateAsync(DriveJob job, VaultPath path, Stream content, long length, CancellationToken ct) =>
        CreateAsync(job, path, DriveAction.Create, content, length, ct);

    /// <summary>Brings back <paramref name="version"/>, whose content is <paramref name="content"/>, where it was: as a new file, or in
    /// place of the version <paramref name="etag"/> of the one that is there, which is kept first as by any change (§7).
    /// <paramref name="hold"/> keeps the version from being deleted, and is false once it was.</summary>
    public async Task<DriveWritten> RestoreAsync(
        DriveJob job, KeptVersionInfo version, Stream content, string? etag, Func<CancellationToken, Task<bool>> hold, CancellationToken ct)
    {
        if (version.Drive != job.Drive.Id) throw new InvalidOperationException($"This version isn't of drive {job.Drive.Id}");
        var path = DriveSync.VaultPathOf(job.Drive, version.Path) ?? throw new DriveException(DriveException.BadName, "A file on a drive can't have this name.");
        if (etag is null) return await CreateAsync(job, path, DriveAction.Restore, content, version.Size, ct);
        if (!DriveText.IsEditable(path.Name)) throw new DriveException(DriveException.NotWritable, "Kumbu² changes only Markdown and Python files on a drive. Download this version, and replace the file on the server itself.");
        if (version.Size > NoteWriter.MaxBytes) throw new DriveException(DriveException.TooLarge, "This version is larger than Kumbu² writes to a file (1 MB). Download it, and replace the file on the server itself.");
        var buffer = new MemoryStream();
        try
        {
            await content.CopyToAsync(buffer, ct);
        }
        catch (InvalidDataException)
        {
            throw DamagedVersion();
        }

        var bytes = buffer.ToArray();
        var sha = SHA256.HashData(bytes);
        return await ChangeAsync(job, path, DriveAction.Restore, etag, null, bytes.Length, async (settings, kept) =>
        {
            // Read before the drive's turn and the keeping, which may both have taken longer than that read held it.
            if (!await hold(CancellationToken.None)) throw DamagedVersion();
            return await client.ReplaceFileAsync(Credentials(settings), kept, bytes, CancellationToken.None);
        }, () => sha, ct);
    }

    private async Task<DriveWritten> CreateAsync(DriveJob job, VaultPath path, string action, Stream content, long length, CancellationToken ct)
    {
        if (length < 0 || length > MaxFileBytes) throw new DriveException(DriveException.TooLarge, "This file is larger than Kumbu² uploads.");
        var v = job.Drive;
        using var open = store.KeepOpen(v);
        using var turn = await TurnAsync(v, ct);
        var settings = await ReadyAsync(job, ct);
        var target = await NewFileAsync(v, settings, path, ct);
        using var hashed = new Hashed(content, length);
        try
        {
            return await SendAsync(
                job, settings, path, target, action, null, length,
                () => client.CreateFileAsync(settings.Address, Credentials(settings), target, hashed, length, CancellationToken.None), hashed.Sha256, ct);
        }
        catch (DriveException e) when (e.Code == DriveException.NotWritten && hashed.Damaged)
        {
            throw DamagedVersion();
        }
    }

    /// <summary>Writes <paramref name="text"/> in place of the version <paramref name="based"/> of a Markdown or Python file.</summary>
    public async Task<DriveWritten> ReplaceAsync(DriveJob job, VaultPath path, DriveTextVersion based, string text, CancellationToken ct)
    {
        if (!DriveText.IsEditable(path.Name)) throw new DriveException(DriveException.NotWritable, "Kumbu² changes only Markdown and Python files on a drive.");
        var bytes = DriveText.Bytes(text, based);
        if (bytes.Length > NoteWriter.MaxBytes) throw new DriveException(DriveException.TooLarge, "This text is larger than Kumbu² writes to a file (1 MB).");
        var sha = SHA256.HashData(bytes);
        return await ChangeAsync(job, path, DriveAction.Replace, based.ETag, based.Sha256, bytes.Length, (settings, kept) =>
            client.ReplaceFileAsync(Credentials(settings), kept, bytes, CancellationToken.None), () => sha, ct);
    }

    /// <summary>Deletes the file at <paramref name="path"/>, if it is still the version <paramref name="etag"/> names.</summary>
    public Task<DriveWritten> DeleteAsync(DriveJob job, VaultPath path, string etag, CancellationToken ct) =>
        ChangeAsync(job, path, DriveAction.Delete, etag, null, null, (settings, kept) =>
            client.DeleteFileAsync(Credentials(settings), kept, CancellationToken.None), () => null, ct);

    /// <summary>A change of an existing file: check, keep, then <paramref name="send"/>.</summary>
    private async Task<DriveWritten> ChangeAsync(
        DriveJob job, VaultPath path, string action, string etag, byte[]? basedOn, long? length, Func<DriveSettings, KeptVersion, Task<DavWrite>> send, Func<byte[]?> sha,
        CancellationToken ct)
    {
        var v = job.Drive;
        using var open = store.KeepOpen(v);
        using var turn = await TurnAsync(v, ct);
        var settings = await ReadyAsync(job, ct);
        if (v.Drive!.Listing.Files.GetValueOrDefault(path)?.Path is not { } target) throw GoneNow();
        RequirePicked(settings, target);

        var state = await client.StateAsync(settings.Address, Credentials(settings), target, ct) ?? throw GoneNow();
        if (state.IsFolder || state.ETag != etag) throw WebDavClient.Changed();
        KeptVersion kept;
        await using (var file = await client.GetForKeepingAsync(settings.Address, Credentials(settings), state, MaxFileBytes, ct))
        {
            kept = await versions.KeepAsync(job.Owner, v.Id, v.Shown, file, basedOn, ct);
        }

        return await SendAsync(job, settings, path, target, action, kept, length ?? state.Size, () => send(settings, kept), sha, ct);
    }

    /// <summary>From the record's entry on. <paramref name="kept"/>: null for a new file; <paramref name="sha"/>: the hash of what was
    /// sent, null for a deletion and for a body that wasn't read to its end.</summary>
    private async Task<DriveWritten> SendAsync(
        DriveJob job, DriveSettings settings, VaultPath path, string target, string action, KeptVersion? kept, long? length, Func<Task<DavWrite>> send, Func<byte[]?> sha,
        CancellationToken ct)
    {
        var v = job.Drive;
        DriveRecord.Open entry;
        try
        {
            await RequireStillAsync(job, target, ct);
            ct.ThrowIfCancellationRequested();
            entry = await record.BeginAsync(
                job.Owner, v.Id, new DriveWriteDetails(v.Shown, target, action, DriveOutcome.Unknown, job.Agent, job.ApprovedBy, kept?.Id.ToString(), length), job.Attempt, job.Alongside, CancellationToken.None);
        }
        catch
        {
            if (kept is not null) await QuietlyAsync(v, "forget a version", () => versions.ForgetAsync(kept));
            throw;
        }

        DavWrite answer;
        try
        {
            // Once more: the entry took a transaction of its own, and what was switched off or unpicked during it holds too.
            await RequireStillAsync(job, target, CancellationToken.None);
            answer = await send();
        }
        catch
        {
            // Whatever goes wrong once a request is out is an answer without a status: this one never went out.
            await QuietlyAsync(v, "settle the record", () => record.SettleAsync(entry, DriveOutcome.NotWritten, CancellationToken.None));
            if (kept is not null) await QuietlyAsync(v, "forget a version", () => versions.ForgetAsync(kept));
            throw;
        }

        var (outcome, state, other) = await OutcomeAsync(settings, target, kept, action == DriveAction.Delete, length, sha(), answer);
        log.LogInformation("Drive {Vault}: a {Action} ended {Outcome} after {Status}", v.Id, action, outcome, answer.Status);
        // Gone, and nothing says that this deletion did it: someone may have moved the file, so "deleted" would be a guess.
        var vanished = action == DriveAction.Delete && other && state is null;
        if (vanished) await QuietlyAsync(v, "update the listing", () => reader.ChangeAsync(v, path, l => l with { Files = l.Files.Remove(path) }, CancellationToken.None));
        if (kept is null && answer is { Succeeded: true, Status: not 201 })
        {
            // Only a 201 says "new": this one may have gone onto a file made in between, by a server that ignores the condition here.
            await StopAsync(v, ConditionCheck.CreateOverwrites);
            throw new DriveException(DriveException.Unknown,
                "The server took this upload, and didn't say that it is a new file: it may have replaced one made there just before. Look at the file. Kumbu² has switched changes off for this drive.");
        }

        if (outcome == DriveOutcome.Unknown)
        {
            throw new DriveException(DriveException.Unknown, vanished
                ? "The file is gone from here, but nothing tells whether by this deletion or because someone moved or deleted it. A copy is kept."
                : "Nothing tells whether the server made this change. Look at the file before you try again" + (kept is null ? "." : "; what was there before is kept."));
        }

        // The write has its outcome whatever becomes of these: the entry then goes on saying "unknown", the version stays longer undeletable.
        await QuietlyAsync(v, "settle the record", () => record.SettleAsync(entry, outcome, CancellationToken.None));
        if (kept is not null) await QuietlyAsync(v, "settle a version", () => versions.SettledAsync(kept, outcome, CancellationToken.None));
        if (outcome == DriveOutcome.NotWritten)
        {
            throw vanished ? new DriveException(DriveException.Gone, "The server refused this deletion, and the file is no longer there: someone moved or deleted it.")
                : kept is null && answer.Status is null && !other && sha() is null ? new DriveException(DriveException.NotWritten, "The upload broke off, and the server has no file of it so far.")
                : NotWritten(answer.Status, other, kept is null);
        }

        var file = state is null ? null : new DriveFile(target, state.Size ?? 0, state.Modified, state.ETag, DriveFile.IsIndexable(target));
        await QuietlyAsync(v, "update the listing", () => reader.ChangeAsync(
            v, path,
            // A folder unpicked while the write was on its way has left the listing, and stays out.
            l => file is null ? l with { Files = l.Files.Remove(path) }
                : v.Drive!.Picks?.Any(p => DriveSync.IsBelow(target, p)) != true ? l
                : l with { Files = l.Files.SetItem(path, file), Folders = l.Folders.Union(Above(path)) },
            CancellationToken.None));
        return new DriveWritten(file, kept?.Id.ToString());
    }

    /// <summary>What became of a write (§4, "Answers"): asked of the server, whatever it answered, as something on the way may have
    /// sent a request twice or lost its answer. <c>Other</c>: something else is there than was, or than was sent.</summary>
    private async Task<(string Outcome, DavEntry? State, bool Other)> OutcomeAsync(
        DriveSettings settings, string target, KeptVersion? kept, bool delete, long? length, byte[]? sha, DavWrite answer)
    {
        DavEntry? state;
        try
        {
            state = await client.StateAsync(settings.Address, Credentials(settings), target, CancellationToken.None);
            if (delete)
            {
                if (state is null)
                {
                    if (answer.Succeeded) return (DriveOutcome.Done, null, false);
                    // A 404 or 412 may answer a request sent twice on the way, whose first was this deletion.
                    return (Refuses(answer) && answer.Status is not (404 or 410 or 412) ? DriveOutcome.NotWritten : DriveOutcome.Unknown, null, true);
                }
            }
            // Refused, or no answer, and the version is still the kept one: not written, even where the text happens to be the same.
            else if (!answer.Succeeded && kept is not null && state?.StrongETag == kept.ETag)
            {
                return (DriveOutcome.NotWritten, state, false);
            }
            else if (state is { IsFolder: false } && state.Size == length && sha is not null
                // A new file may be large: its ETag tells, or where the answer gave none, its size. A text is read again.
                && ((answer.Succeeded && kept is null && (answer.ETag is null || answer.ETag == state.StrongETag)) || await HoldsAsync(settings, state, sha)))
            {
                return (DriveOutcome.Done, state, false);
            }
        }
        catch (Exception e)
        {
            // The request is out: whatever keeps us from looking, nothing is known.
            log.LogWarning("Could not look at a drive's file after a write: {Exception}", e.GetType().Name);
            return (DriveOutcome.Unknown, null, false);
        }

        // Taken as new and not there: moved or deleted since, by whoever. "Not written" would have it uploaded twice.
        if (kept is null && state is null && answer.Status is >= 200 and < 300) return (DriveOutcome.Unknown, null, false);
        // As it was before.
        if (kept is null ? state is null : state?.StrongETag == kept.ETag) return (DriveOutcome.NotWritten, state, false);
        // Another change is there. After a refusal ours wasn't made; after any other answer it may have been, and been changed again.
        return (Refuses(answer) ? DriveOutcome.NotWritten : DriveOutcome.Unknown, state, true);
    }

    private static bool Refuses(DavWrite answer) => answer.Status is >= 300 and < 500 or 507;

    private async Task<bool> HoldsAsync(DriveSettings settings, DavEntry state, byte[] sha)
    {
        using var limit = new CancellationTokenSource(WebDavClient.KeepDeadline);
        try
        {
            await using var file = await client.GetAsync(settings.Address, Credentials(settings), state.Path, state.Size!.Value, limit.Token);
            return (await SHA256.HashDataAsync(file.Content, limit.Token)).AsSpan().SequenceEqual(sha);
        }
        catch (OperationCanceledException)
        {
            throw new DriveException(DriveException.Timeout, "The server didn't send the file in time.");
        }
    }

    private static DriveException NotWritten(int? status, bool other, bool create) => status switch
    {
        _ when other => create ? NameTaken() : WebDavClient.Changed(),
        423 => new(DriveException.Locked, "Someone has this file open, and the server has locked it. Try again when they have closed it."),
        401 => new(DriveException.Unauthorised, "The server refused the username or password."),
        403 => new(DriveException.Forbidden, "The server doesn't let you change files here."),
        404 or 409 => new(DriveException.NoFolder, "The folder is no longer on the server."),
        412 => WebDavClient.Changed(),
        413 => new(DriveException.TooLarge, "This file is too large for the server."),
        507 => new(DriveException.ServerFull, "The server is out of space."),
        >= 300 and < 400 => new(DriveException.Redirect, "The server sends this file elsewhere, and Kumbu² follows no redirects."),
        null => new(DriveException.NotWritten, "The server didn't answer, and didn't change the file so far."),
        < 300 => new(DriveException.NotWritten, "The server took the change, and didn't make it so far."),
        _ => new(DriveException.NotWritten, $"The server answered with an error ({status}) and didn't change the file so far."),
    };

    /// <summary>The settings, once everything that has to be on is, and the server's conditions were checked lately (§6).</summary>
    private async Task<DriveSettings> ReadyAsync(DriveJob job, CancellationToken ct)
    {
        var v = job.Drive;
        await RequireServerAllowsAsync(v, job.Owner.UserId, ct);
        var settings = await store.SettingsAsync(v, ct);
        if (_stopped.TryGetValue(v.Id, out var caught))
        {
            await StopAsync(v, caught);
            throw new DriveException(DriveException.CheckFailed, FailedSentence(caught));
        }

        RequireOn(settings);
        var server = await client.VersionAsync(settings.Address, Credentials(settings), ct);
        var age = settings.Writing.Check is { Failed: null } last && last.Server == server ? time.GetUtcNow() - last.At : TimeSpan.MaxValue;
        if (age < TimeSpan.Zero || age >= CheckHolds)
        {
            if ((await CheckAsync(v, job.Owner.UserId, settings, server, w => w.Allowed, ct)).Failed is { } failed) throw new DriveException(DriveException.CheckFailed, FailedSentence(failed));
        }

        return settings;
    }

    /// <summary>Switches writing off after its server was caught at <paramref name="step"/>. Until that is stored, which a
    /// re-encryption or the database may refuse, this server remembers it.</summary>
    private async Task StopAsync(UnlockedVault v, string step)
    {
        _stopped[v.Id] = step;
        await QuietlyAsync(v, "stop writing", async () =>
        {
            await store.ChangeWritingAsync(
                v, w => w with { Allowed = false, Check = new DriveCheck(time.GetUtcNow(), w.Check?.Server ?? "", step) }, CancellationToken.None);
            _stopped.TryRemove(v.Id, out _);
        });
    }

    private async Task RequireServerAllowsAsync(UnlockedVault v, string owner, CancellationToken ct)
    {
        if (v.Drive is null || v.Owner != owner) throw new InvalidOperationException($"Vault {v.Id} is no drive of the caller's");
        store.CheckWritable(v);
        // The note store asks the mark of every write (ADR 0147), and this one doesn't pass there.
        if ((v.Protection ?? Protection.None).SeenBy(null).Any) throw new DriveException(DriveException.WritingOff, "This drive is marked read-only. Its owner can lift the mark.");
        if (!options.Value.Drives.Writing) throw new DriveException(DriveException.WritingOff, "Your admin hasn't switched on changes to drives.");
        if (!await mounts.AllowedAsync(owner, VaultKinds.WebDav, ct)) throw new DriveException(DriveException.WritingOff, "Your admin doesn't allow drives.");
    }

    /// <summary>What may have changed since the start of the write, keeping a large file taking long: whatever was switched off, marked or
    /// unpicked meanwhile holds, and a drive removed has no settings any more.</summary>
    private async Task RequireStillAsync(DriveJob job, string target, CancellationToken ct)
    {
        await RequireServerAllowsAsync(job.Drive, job.Owner.UserId, ct);
        var now = await store.SettingsAsync(job.Drive, ct);
        RequireOn(now);
        RequirePicked(now, target);
    }

    private static void RequireOn(DriveSettings settings)
    {
        if (settings.Writing.Allowed) return;
        throw settings.Writing.Check?.Failed is { } failed
            ? new DriveException(DriveException.CheckFailed, FailedSentence(failed))
            : new DriveException(DriveException.WritingOff, "Changes are switched off for this drive. Its owner can allow them in the drive's settings.");
    }

    private static void RequirePicked(DriveSettings settings, string target)
    {
        if (!settings.Picks.Any(p => DriveSync.IsBelow(target, p))) throw new DriveException(DriveException.NoFolder, "This file isn't in a folder you picked for this drive.");
    }

    /// <summary>Checks the server's conditions in the first picked folder that takes a file, and stores what it found; a failed check
    /// switches writing off. The test file's name is stored before the file is made, so a crash leaves none unnamed; and right
    /// before it is made, whatever stops a write stops it as well, the switch as <paramref name="wanted"/> has it.</summary>
    private async Task<DriveCheck> CheckAsync(
        UnlockedVault v, string owner, DriveSettings settings, string server, Func<DriveWriting, bool> wanted, CancellationToken ct)
    {
        if (await ForgetGoneAsync(v, settings, ct) >= MaxLeft)
        {
            throw new DriveException(DriveException.CheckFailed, $"Checks left {MaxLeft} test files on the server, so Kumbu² makes no more. Remove them there first; the drive's settings name them.");
        }

        ConditionCheck? found = null;
        var cleaned = new List<string>();
        foreach (var pick in settings.Picks.Where(p => settings.Missing?.Contains(p) != true))
        {
            // Gone since the listing: that says nothing of the server.
            if (await GoneAsync(settings, pick, ct)) continue;
            string? name = null;
            found = await client.CheckConditionsAsync(settings.Address, Credentials(settings), pick, async n =>
            {
                name = n;
                await store.ChangeWritingAsync(v, w => w with { Left = [.. w.Left, n] }, ct);
                try
                {
                    await RequireServerAllowsAsync(v, owner, ct);
                    var now = await store.SettingsAsync(v, ct);
                    if (!wanted(now.Writing)) throw new DriveException(DriveException.WritingOff, "Changes were switched off for this drive meanwhile.");
                    RequirePicked(now, n);
                }
                catch
                {
                    await QuietlyAsync(v, "forget a test file", () => store.ChangeWritingAsync(v, w => w with { Left = [.. w.Left.Where(l => l != n)] }, CancellationToken.None));
                    throw;
                }
            }, ct);
            if (!found.LeftBehind && name is not null) cleaned.Add(name);
            // One left behind is enough: the next folder would only get another.
            if (found.Failed != ConditionCheck.NotCreated || found.LeftBehind) break;
        }

        // Nothing was tried, so nothing is known: the folders may be back in a while.
        if (found is null) throw new DriveException(DriveException.NoFolder, "None of the folders you picked is on the server now.");
        var check = new DriveCheck(time.GetUtcNow(), server, found.Failed);
        if (check.Failed is { } step) _stopped[v.Id] = step;
        try
        {
            await store.ChangeWritingAsync(
                v, w => w with { Allowed = w.Allowed && check.Failed is null, Check = check, Left = [.. w.Left.Except(cleaned)] }, CancellationToken.None, Credentials(settings));
            if (check.Failed is not null) _stopped.TryRemove(v.Id, out _);
        }
        catch (DriveException)
        {
            // The password was changed meanwhile, and the next write checks with the new one.
            _stopped.TryRemove(v.Id, out _);
            throw;
        }

        log.LogInformation("Drive {Vault}: its server's conditions were checked: {Result}", v.Id, check.Failed ?? "passed");
        return check;
    }

    private async Task<bool> GoneAsync(DriveSettings settings, string folder, CancellationToken ct)
    {
        try
        {
            return await client.StateAsync(settings.Address, Credentials(settings), folder, ct, folder: true) is null;
        }
        catch (DriveException e) when (e.Code == DriveException.Forbidden)
        {
            // One she may write to but not list: the test file tells.
            return false;
        }
    }

    /// <summary>Test files named as left that are gone by now aren't named any more; returns how many still are.</summary>
    private async Task<int> ForgetGoneAsync(UnlockedVault v, DriveSettings settings, CancellationToken ct)
    {
        var gone = new List<string>();
        foreach (var left in settings.Writing.Left)
        {
            try
            {
                if (await client.StateAsync(settings.Address, Credentials(settings), left, ct) is null) gone.Add(left);
            }
            catch (DriveException e) when (e.Code is not (DriveException.Unreachable or DriveException.Timeout or DriveException.Unauthorised))
            {
                // Its folder may be closed to her by now: it stays named, and the check goes on.
            }
        }

        if (gone.Count > 0) await store.ChangeWritingAsync(v, w => w with { Left = [.. w.Left.Except(gone)] }, ct);
        return settings.Writing.Left.Count - gone.Count;
    }

    internal static string FailedSentence(string step) => step switch
    {
        ConditionCheck.NotCreated => "The server takes no new file in any of the folders you picked, so this drive stays read-only.",
        ConditionCheck.NoStrongETag => "The server doesn't say reliably which version of a file it holds, so this drive stays read-only.",
        _ => $"The server doesn't protect files that someone else changed meanwhile ({step}), so this drive stays read-only.",
    };

    /// <summary>Where a new file at <paramref name="path"/> goes on the server: the picked folder and those below it as the server spells
    /// them, whatever Unicode form that is, and in the last one no name Kumbu² would show as the same.</summary>
    private async Task<string> NewFileAsync(UnlockedVault v, DriveSettings settings, VaultPath path, CancellationToken ct)
    {
        var name = path.Name;
        if (path.Segments.Count < 2 || name.Contains('\\') || name.Any(char.IsControl) || Encoding.UTF8.GetByteCount(name) > WebDavClient.MaxNameBytes)
        {
            throw new DriveException(DriveException.BadName, "A file on a drive can't have this name.");
        }

        // The picked folder that holds it.
        var folder = path.Segments.Take(path.Segments.Count - 1).ToList();
        var at = settings.Picks.Where(p => settings.Missing?.Contains(p) != true)
            .FirstOrDefault(p => DriveSync.VaultPathOf(v, p) is { } pick && pick.Segments.Count <= folder.Count && pick.Segments.SequenceEqual(folder.Take(pick.Segments.Count), StringComparer.Ordinal))
            ?? throw new DriveException(DriveException.NoFolder, "This isn't a folder you picked for this drive.");
        for (var depth = DriveSync.VaultPathOf(v, at)!.Segments.Count; ; depth++)
        {
            IReadOnlyList<DavEntry> entries;
            try
            {
                entries = await client.ListAsync(settings.Address, Credentials(settings), at, ct);
            }
            catch (DriveException e) when (e.Code == DriveException.Gone)
            {
                throw NoFolder();
            }

            var wanted = depth < folder.Count ? folder[depth] : name;
            var same = entries.Where(e => DriveSync.VaultPathOf(v, e.Path) is { } p && p.Segments.Count == depth + 1 && p.Name == wanted).ToList();
            if (depth == folder.Count)
            {
                if (same.Count > 0) throw NameTaken();
                var target = (at == "/" ? "" : at) + "/" + name;
                return Encoding.UTF8.GetByteCount(target) <= WebDavClient.MaxPathBytes ? target : throw new DriveException(DriveException.BadName, "This path is too long.");
            }

            // Two spellings of one folder: which of them she means can't be told.
            if (same is not [{ IsFolder: true } next]) throw NoFolder();
            at = next.Path;
        }

        static DriveException NoFolder() => new(DriveException.NoFolder, "The folder is no longer on the server.");
    }

    private static DriveException DamagedVersion() => new(DriveException.BadContent, "This kept version is damaged or was deleted meanwhile, so it can't be restored. Nothing was changed.");

    private static DriveException NameTaken() => new(DriveException.Exists, "A file of this name is there already, and Kumbu² never uploads onto one.");

    private static DriveException GoneNow() => new(DriveException.Gone, "This file or folder is no longer on the server.");

    private static DriveCredentials Credentials(DriveSettings s) => new(s.Username, s.Password);

    /// <summary>The folders above <paramref name="path"/>, without the drive itself.</summary>
    private static IEnumerable<VaultPath> Above(VaultPath path) =>
        Enumerable.Range(2, Math.Max(0, path.Segments.Count - 2)).Select(n => VaultPath.TryParse("/" + string.Join('/', path.Segments.Take(n)), out var p) ? p : throw new InvalidOperationException());

    private async Task<IDisposable> TurnAsync(UnlockedVault v, CancellationToken ct)
    {
        var turn = _turns.GetOrAdd(v.Id, _ => new SemaphoreSlim(1, 1));
        await turn.WaitAsync(ct);
        return new Turn(turn);
    }

    private sealed class Turn(SemaphoreSlim gate) : IDisposable
    {
        public void Dispose() => gate.Release();
    }

    private async Task QuietlyAsync(UnlockedVault v, string what, Func<Task> work)
    {
        try
        {
            await work();
        }
        catch (Exception e)
        {
            log.LogWarning("Drive {Vault}: could not {What}: {Exception}", v.Id, what, e.GetType().Name);
        }
    }

    /// <summary>An upload as it is read, hashed: what the server has afterwards is compared with it.</summary>
    private sealed class Hashed(Stream inner, long length) : Stream
    {
        private readonly IncrementalHash _hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        private long _left = length;

        /// <summary>The hash of the whole; null while not all of its length was read, as when it broke off.</summary>
        public byte[]? Sha256() => _left == 0 ? _hash.GetCurrentHash() : null;

        /// <summary>Whether a kept version's content ended the reading, as it doesn't open.</summary>
        public bool Damaged { get; private set; }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            int read;
            try
            {
                read = await inner.ReadAsync(buffer, cancellationToken);
            }
            catch (InvalidDataException)
            {
                Damaged = true;
                throw;
            }

            _hash.AppendData(buffer.Span[..read]);
            _left -= read;
            return read;
        }

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing) _hash.Dispose();
            base.Dispose(disposing);
        }
    }
}
