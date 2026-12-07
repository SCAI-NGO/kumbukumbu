// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Core.Sh;
using Kumbu.Server.Vaults;

namespace Kumbu.Server.Publishing;

/// <summary>
/// Who a link lets in, and until when (ADR 0128): an expiry, after which the link reads as a withdrawn one, and a
/// reader password, kept in the reader slot. The copy stays until its owner withdraws it, so an expired link opens again
/// once she moves its expiry. What widens the way in (a later expiry or none, a new password or none) takes what Update
/// copy takes; what narrows it (an earlier expiry, a first password) works like Unpublish, also with publishing off.
/// </summary>
internal sealed partial class Publications
{
    public async Task SetExpiryAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, DateTime? expiresAt, CancellationToken ct)
    {
        CheckExpiry(expiresAt);
        var stored = access.ToVault(note);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            Check(access, publishing: false);
            var entry = Find(record, stored) ?? throw (await notes.GetAsync(note, ct) is null ? NoSuchNote(note) : NotPublished(note));
            if (entry.ExpiresAt == expiresAt) return;
            // Narrowing: an expiry where there was none, or one earlier than a live link's.
            var narrows = expiresAt is not null && (entry.ExpiresAt is null || (entry.ExpiresAt > Now && expiresAt < entry.ExpiresAt));
            if (!narrows) Check(access, publishing: true);

            var next = record with { Publications = [.. record.Publications.Select(p => p.Id == entry.Id ? entry with { ExpiresAt = expiresAt } : p)] };
            if (await WriteAsync(access, attempt, async session =>
            {
                await store.SetExpiryAsync(session, entry.Code, expiresAt, ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct))
            {
                return;
            }
        }
    }

    /// <summary>Sets, changes or (with null) removes the link's reader password; every reader who gave the old one is
    /// asked again.</summary>
    public async Task SetLockAsync(VaultAccess access, EncryptedNoteStore notes, VaultPath note, ReaderLock? readerLock, CancellationToken ct)
    {
        var stored = access.ToVault(note);
        for (var attempt = 1; ; attempt++)
        {
            var (doc, record) = await store.ReadAsync(null, access.Vault, ct);
            Check(access, publishing: false);
            var entry = Find(record, stored) ?? throw (await notes.GetAsync(note, ct) is null ? NoSuchNote(note) : NotPublished(note));
            if (readerLock is null && entry.Locked != true) return;
            // A first password only narrows the way in; a new one, or none, lets others in.
            if (entry.Locked == true) Check(access, publishing: true);
            var next = record with { Publications = [.. record.Publications.Select(p => p.Id == entry.Id ? entry with { Locked = readerLock is null ? null : true } : p)] };
            if (await WriteAsync(access, attempt, async session =>
            {
                await store.SetLockAsync(session, entry.Code, entry.Key, readerLock, ct);
                await store.WriteAsync(session, access.Vault, doc, next, ct);
            }, ct))
            {
                return;
            }
        }
    }

    /// <summary>An expiry lies ahead; one already past would publish a link that opens nothing.</summary>
    private void CheckExpiry(DateTime? expiresAt)
    {
        if (expiresAt <= Now) throw new PublishRefusedException("the expiry must lie ahead", ShellErrorKind.Invalid);
    }
}
