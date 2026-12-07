// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Core.Sh;
using Kumbu.Server.Auth;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Publishing;

/// <summary><c>sh publish</c> for the request's caller (publish spec §3.9), over <see cref="Publications"/>, which
/// makes every check. Paths are in the caller's view.</summary>
internal sealed class ShellPublisher(
    Publications publications, RequestCaller caller, EncryptedNoteStore store, IHttpContextAccessor http, IOptions<KumbuOptions> options,
    Api.HeavyCallGate gate) : IPublisher
{
    public async Task<IReadOnlyList<PublicationLine>> ListAsync(VaultPath under, CancellationToken ct)
    {
        // As ls takes them: marked as used, a vault being re-keyed left out at the root and busy by name.
        var vaults = await store.UsedVaultsAsync(under, ct);
        IEnumerable<(VaultAccess Access, VaultPath Under)> scopes = under.IsRoot
            ? vaults.Select(a => (a, VaultPath.Root.Child(a.Name)))
            : [(vaults.FirstOrDefault() ?? throw new PublishRefusedException($"{under}: no such vault", ShellErrorKind.NotFound), under)];
        var lines = new List<PublicationLine>();
        foreach (var (access, scope) in scopes)
        {
            lines.AddRange((await publications.ListAsync(access, store, scope, null, ct)).Select(s => new PublicationLine(s.Note, s.SnapshotAt, s.Older, s.Notes, s.Auto, s.ExpiresAt, s.Locked)));
        }

        return lines;
    }

    public async Task<PublishOutcome> AddAsync(VaultPath note, PublishWalk options, CancellationToken ct)
    {
        var access = await AccessAsync(note, ct);
        using var place = await PlaceAsync(ct);
        if (options.DryRun)
        {
            var preview = await publications.PreviewAsync(access, store, note, options.Depth ?? 0, options.Without ?? [], ct);
            return new PublishOutcome(
                null, default, [.. preview.Plain.Where(p => p != PublishOutcome.PdfsNotYet)], preview.Plain.Contains(PublishOutcome.PdfsNotYet),
                [.. preview.Notes.Select(n => n.Path)], [.. preview.LeftOut.Select(l => new LeftOutNote(l.Path, l.Reason))], DryRun: true);
        }

        // The dev token has no user; its access may never publish, so Publications refuses it before the id is used.
        var (by, byRef) = Writer(access);
        var published = await publications.PublishAsync(access, store, note, caller.User?.Id ?? "", by, byRef, BaseUrl, ct, options.Depth ?? 0, options.Without, auto: options.Auto,
            expiresAt: options.ExpiresAt);
        return Outcome(published.Link, published) with { Auto = options.Auto, ExpiresAt = options.ExpiresAt };
    }

    public async Task<PublishOutcome> UpdateAsync(VaultPath note, PublishWalk options, CancellationToken ct)
    {
        var access = await AccessAsync(note, ct);
        var (by, byRef) = Writer(access);
        using var place = await PlaceAsync(ct);
        var updated = await publications.UpdateAsync(access, store, note, by, byRef, BaseUrl, ct, options.Depth, options.Without);
        return Outcome(null, updated);
    }

    /// <summary>A place of the caller's account at the gate of the calls that cost seconds of CPU, or busy.</summary>
    private async Task<IDisposable> PlaceAsync(CancellationToken ct) =>
        await gate.TryStartAsync(caller.User?.Id ?? "", ct)
        ?? throw new PublishRefusedException("the server is busy; try again in a moment", ShellErrorKind.Unavailable);

    public async Task WithdrawAsync(VaultPath note, CancellationToken ct)
    {
        var access = await AccessAsync(note, ct);
        var (by, byRef) = Writer(access);
        await publications.WithdrawAsync(access, store, note, by, byRef, ct);
    }

    public async Task SetAutoAsync(VaultPath note, bool auto, CancellationToken ct)
    {
        var access = await AccessAsync(note, ct);
        await publications.SetAutoAsync(access, store, note, auto, BaseUrl, ct);
    }

    public async Task SetExpiryAsync(VaultPath note, DateTime? expiresAt, CancellationToken ct)
    {
        var access = await AccessAsync(note, ct);
        await publications.SetExpiryAsync(access, store, note, expiresAt, requireWindow: null, ct);
    }

    /// <summary>Who the record names. A member is refused before anything is written, so she gets
    /// <see cref="WriterRef.Unknown"/>, which no write stores: never the credential's unscoped reference, and no writer
    /// id (a member without one would fail in <c>ReferenceIn</c> instead of being refused).</summary>
    private (string By, WriterRef ByRef) Writer(VaultAccess access) =>
        access.Membership is null ? (caller.WriterIn(access.Name), caller.ReferenceIn(access.Name)) : ("", WriterRef.Unknown);

    /// <summary>The server's list ends in <see cref="PublishOutcome.PdfsNotYet"/> when PDFs were left out; the shell
    /// gets that as a fact.</summary>
    private static PublishOutcome Outcome(string? link, PublishedNote made) =>
        new(link, made.SnapshotAt, [.. made.Plain.Where(p => p != PublishOutcome.PdfsNotYet)], made.Plain.Contains(PublishOutcome.PdfsNotYet),
            made.Notes?.Select(n => n.Path).ToList(), made.LeftOut?.Select(l => new LeftOutNote(l.Path, l.Reason)).ToList(), made.Added, made.Removed);

    private string BaseUrl => Publications.BaseUrl(http.HttpContext!, options.Value);

    /// <summary>The caller's access to the vault the note lies in, marked as used; a path outside every vault it opens
    /// is no note, and a vault being re-keyed is busy.</summary>
    private async Task<VaultAccess> AccessAsync(VaultPath note, CancellationToken ct) =>
        (note.Segments.Count < 2 ? null : (await store.UsedVaultsAsync(note, ct)).FirstOrDefault())
        ?? throw new PublishRefusedException($"{note}: no such note", ShellErrorKind.NotFound);
}
