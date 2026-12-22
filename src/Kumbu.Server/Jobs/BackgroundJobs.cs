// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Jobs;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Server.Ai.Documents;
using Kumbu.Server.Attachments;
using Kumbu.Server.Auth;
using Kumbu.Server.Drives;
using Kumbu.Server.Search;
using Kumbu.Server.Vaults;
using Microsoft.Extensions.Options;

namespace Kumbu.Server.Jobs;

/// <summary>The files behind a job: <c>now</c>, those being worked on; <c>next</c>, the queue's first in its order; <c>more</c>, how
/// many come after them. Paths inside the vault.</summary>
public sealed record JobFiles(IReadOnlyList<string> Now, IReadOnlyList<string> Next, int More);

/// <summary>
/// The background jobs of the vaults the caller sees (background jobs design; ADR 0218), asked of the parts of the server that do the
/// work whenever the list is read: nothing is recorded. Only vaults the caller opens and her session doesn't hide, and no file that is
/// hidden from the caller (ADR 0148), not even in a count.
/// </summary>
public sealed class BackgroundJobs(
    RequestCaller caller, EncryptedNoteStore store, SearchIndex index, PdfAnalyses analyses, PdfAnalysisRunner pdfs, DriveIndexer drives, RekeyRunner rekeys, VaultCatalog catalog,
    DocumentJobs documents, DocumentJobRunner reading, TimeProvider time, IOptions<KumbuOptions> options) : IBackgroundJobs
{
    /// <summary>The files of a job named at most.</summary>
    public const int MaxFiles = 50;

    public async Task<IReadOnlyList<Job>> ListAsync(CancellationToken ct)
    {
        // A locked vault has no jobs, and the sidebar's asking must not unlock it.
        var vaults = await caller.VaultsOpenNowAsync(ct);
        var waiting = analyses.CanAnalyse ? await analyses.JobCountsAsync([.. vaults.Where(a => catalog.MayIndex(a.Vault)).Select(a => a.Id)], ct) : new Dictionary<string, int>();
        var jobs = new List<Job>();
        foreach (var access in vaults)
        {
            var (vault, name) = (access.Vault, access.Name);
            if (vault.Pending)
            {
                // Also run in the owner's own request, which the runner doesn't know of.
                jobs.Add(catalog.IsRekeying(vault.Id)
                    ? new(JobKinds.ReEncryption, name, JobStates.Running)
                    : new(JobKinds.ReEncryption, name, JobStates.Waiting, Reason: rekeys.IsBackingOff(vault.Id) ? JobReasons.Retry : null));
                continue;
            }

            if (vault.Kind == VaultKinds.WebDav)
            {
                if (await DriveAsync(access, ct) is { } drive) jobs.Add(drive);
                continue;
            }

            if (Search(access) is { } search) jobs.Add(search);
            // A reader could do nothing about it.
            if (MayRetry(access) && index.FailedIn(vault).Count(p => Shows(access, p)) is > 0 and var failed)
            {
                jobs.Add(new(JobKinds.SemanticSearch, name, JobStates.Failed, failed, NeedsYou: true));
            }

            if (waiting.ContainsKey(vault.Id))
            {
                var (now, next) = await PdfsAsync(access, ct);
                var left = now.Count + next.Count;
                if (left == 0) continue;
                jobs.Add(pdfs.SidecarDown
                    ? new(JobKinds.PdfText, name, JobStates.Waiting, left, Reason: JobReasons.SidecarDown)
                    : new(JobKinds.PdfText, name, now.Count > 0 ? JobStates.Running : JobStates.Waiting, left));
            }
        }

        jobs.AddRange(await DocumentsAsync(vaults, ct));
        return [.. jobs.OrderBy(Rank).ThenBy(j => j.Vault, TextOrder.Default)];
    }

    /// <summary>The files behind the job of <paramref name="kind"/> of the vault, or with <paramref name="failed"/> those that failed; null
    /// if the caller has no such vault, or it is locked. Empty for a job without files.</summary>
    public async Task<JobFiles?> FilesAsync(string kind, string vaultName, bool failed, CancellationToken ct)
    {
        // Asked again and again while the queue is shown: as the list, it unlocks nothing.
        if (Named(await caller.VaultsOpenNowAsync(ct), vaultName) is not { Vault: { Pending: false } vault } access) return null;
        switch (kind)
        {
            case JobKinds.SemanticSearch when failed:
                return Of([], [.. index.FailedIn(vault).OrderBy(p => p.Value, TextOrder.Default)]);
            case JobKinds.SemanticSearch:
                var indexing = index.IndexingIn(vault);
                return Of(indexing is null ? [] : [indexing], [.. index.QueueIn(vault).Concat(index.SettlingIn(vault)).Where(p => p != indexing)]);
            case JobKinds.DriveIndex:
                var (reading, left) = drives.Files(vault.Id);
                return Of(reading, left);
            case JobKinds.PdfText when analyses.CanAnalyse:
                var (now, next) = await PdfsAsync(access, ct);
                return Of(now, next);
            default:
                return Of([], []);
        }

        static JobFiles Of(IReadOnlyList<VaultPath> now, IReadOnlyList<VaultPath> next) =>
            new([.. now.Select(Inside)], [.. next.Take(MaxFiles).Select(Inside)], Math.Max(0, next.Count - MaxFiles));
    }

    /// <summary>Queues anew what failed to be indexed; null if the caller has no such vault, false if she may not write to it.</summary>
    public async Task<bool?> RetryAsync(string vaultName, CancellationToken ct)
    {
        if (Named(await caller.OpenVaultsAsync(ct), vaultName) is not { } access) return null;
        if (!MayRetry(access)) return false;
        if (!access.Vault.Pending) index.RetryFailed(access.Vault);
        return true;
    }

    /// <summary>The PDFs she had turned into notes: hers alone, sealed under her key, so only a session has any. A saved one is over.</summary>
    private async Task<IEnumerable<Job>> DocumentsAsync(IReadOnlyList<VaultAccess> vaults, CancellationToken ct)
    {
        if (!options.Value.AiActions.Enabled || caller.UserKey is not { } key) return [];
        var open = vaults.ToDictionary(v => v.Id);
        return (await documents.ListAsync(caller.User!.Id, key, reading.Holds, null, ct))
            .Where(j => j.State != DocumentStates.Saved && open.ContainsKey(j.Document.Vault))
            .Select(j =>
            {
                var (doc, total) = (j.Document, j.Document.Last - j.Document.First + 1);
                var ended = j.State is DocumentStates.Done or DocumentStates.Failed;
                // A spent budget is nothing she can act on before the next one starts.
                var needsYou = ended || (j.State == DocumentStates.Paused && !(j.Reason == DocumentReasons.Budget && doc.Until > time.GetUtcNow().UtcDateTime));
                return new Job(
                    JobKinds.PdfNotes, open[doc.Vault].Name, j.State, total - doc.Read, total, j.Reason, doc.Until is { } until ? DateOnly.FromDateTime(until) : null, needsYou, j.Id, j.Details.Path,
                    Result: new(j.State == DocumentStates.Done ? "draft" : "job", $"/documents/{j.Id}"));
            });
    }

    private Job? Search(VaultAccess access)
    {
        var vault = access.Vault;
        // One written again while it is being indexed waits too, but is one file.
        var now = index.IndexingIn(vault);
        var indexing = now is not null && Shows(access, now);
        var queued = index.QueueIn(vault).Count(p => p != now && Shows(access, p));
        var left = queued + (indexing ? 1 : 0) + index.SettlingIn(vault).Count(p => p != now && Shows(access, p));
        if (left == 0 || index.Providers.Resolve(vault) is not { } provider || NeverIndexed(provider)) return null;
        // What left the vault waits to leave the index too, so more may be left than there is.
        var job = new Job(JobKinds.SemanticSearch, access.Name, JobStates.Running, left, Math.Max(left, index.IndexableIn(vault).Count(p => Shows(access, p))));
        if (queued == 0 && !indexing) return job with { State = JobStates.Waiting, Reason = JobReasons.Settling };
        if (index.HeldIn(vault) is { } hold)
        {
            return hold.Why == EmbeddingHoldReason.Budget
                ? job with { State = JobStates.Paused, Reason = JobReasons.Budget, Until = hold.Renews }
                : job with { Reason = JobReasons.Rate };
        }

        return Stalled(job, access) ?? job;
    }

    /// <summary>The job where the vault's embedding model or its provider holds it up; null where it doesn't.</summary>
    private Job? Stalled(Job job, VaultAccess access)
    {
        var vault = access.Vault;
        if (index.Providers.Resolve(vault) is not { } provider) return null;
        if (provider.Driver.State == SemanticState.Preparing) return job with { State = JobStates.Waiting, Reason = JobReasons.ModelPreparing };
        // An external provider's own state also pauses for a search that failed; what the index last heard of it counts.
        if (index.UnansweredSince(vault) is not { } since)
        {
            return provider.External || provider.Driver.State == SemanticState.Ready ? null : job with { State = JobStates.Waiting, Reason = JobReasons.ProviderDown };
        }

        // Her own key, which TensorX refuses until she replaces it.
        return vault.EmbeddingProvider == Byok.Provider && vault.EmbeddingKey is { } key && index.Providers.Byok?.RefusedAt(key) >= since
            ? job with { State = JobStates.Paused, Reason = JobReasons.KeyRefused, NeedsYou = access.IsOwner }
            : job with { State = JobStates.Waiting, Reason = JobReasons.ProviderDown };
    }

    /// <summary>On a server without semantic search nothing is ever indexed: nothing the person waits for.</summary>
    private bool NeverIndexed(EmbeddingProvider provider) =>
        provider.Name == EmbeddingProviders.Internal && provider.Driver.State == SemanticState.Off && !options.Value.Search.Enabled;

    private async Task<Job?> DriveAsync(VaultAccess access, CancellationToken ct)
    {
        var (vault, name) = (access.Vault, access.Name);
        if (drives.Progress(vault.Id) is { } progress)
        {
            var job = new Job(JobKinds.DriveIndex, name, JobStates.Running, progress.Total - progress.Done, progress.Total);
            return await index.HoldAsync(vault, ct) is { Why: EmbeddingHoldReason.Rate } ? job with { Reason = JobReasons.Rate } : Stalled(job, access) ?? job;
        }

        switch (vault.Drive?.Status)
        {
            case DriveStatus.Unauthorised:
                return new(JobKinds.DriveIndex, name, JobStates.Failed, Reason: JobReasons.Unauthorised, NeedsYou: true);
            case DriveStatus.OutOfSpace:
                return new(JobKinds.DriveIndex, name, JobStates.Failed, Reason: JobReasons.OutOfSpace, NeedsYou: true);
            case DriveStatus.Paused:
                // The status is the last check's: the budget may have been raised, or the month turned, since.
                return await index.HoldAsync(vault, ct) is { Why: EmbeddingHoldReason.Budget } hold
                    ? new(JobKinds.DriveIndex, name, JobStates.Paused, Reason: JobReasons.Budget, Until: hold.Renews)
                    : new(JobKinds.DriveIndex, name, JobStates.Waiting, Reason: JobReasons.NextCheck);
            default:
                if (drives.LeftFor(vault.Id) is not (> 0 and var left) || index.Providers.Resolve(vault) is not { } provider || NeverIndexed(provider)) return null;
                var rest = new Job(JobKinds.DriveIndex, name, JobStates.Waiting, left, Reason: JobReasons.NextCheck);
                return Stalled(rest, access) ?? rest;
        }
    }

    /// <summary>The jobs name blobs: each PDF of the vault that holds one, in the order of the jobs.</summary>
    private async Task<(IReadOnlyList<VaultPath> Now, IReadOnlyList<VaultPath> Next)> PdfsAsync(VaultAccess access, CancellationToken ct)
    {
        var vault = access.Vault;
        var jobs = (await analyses.JobsAsync(vault.Id, ct)).Select(j => Convert.ToBase64String(j.BlobId)).ToList();
        var wanted = jobs.ToHashSet(StringComparer.Ordinal);
        var paths = new Dictionary<string, VaultPath>(StringComparer.Ordinal);
        foreach (var (path, entry) in vault.Attachments)
        {
            var file = entry.Attachment.Current;
            if (!AttachmentFormat.IsPdf(file) || !EncryptedNoteStore.TryParseBlobId(file.BlobId, out var id)) continue;
            var blob = Convert.ToBase64String(id);
            if (wanted.Contains(blob) && Shows(access, path)) paths.TryAdd(blob, path);
        }

        var now = pdfs.Analysing is { } running && running.Vault == vault.Id ? running.Blob : null;
        // A blob without a path is an earlier version's, or was deleted since.
        var named = jobs.Where(paths.ContainsKey).ToLookup(b => b == now, b => paths[b]);
        return ([.. named[true]], [.. named[false]]);
    }

    /// <summary>Whether the caller may know of the file: for one that some are hidden from, only a file that is there and shown to it.</summary>
    private bool Shows(VaultAccess access, VaultPath path) =>
        !store.MayHide || ((access.Vault.Notes.ContainsKey(path) || access.Vault.Attachments.ContainsKey(path)) && !store.HiddenIn(access, path));

    private static int Rank(Job j) => j.NeedsYou ? 0 : j.State switch { JobStates.Running => 1, JobStates.Waiting => 2, JobStates.Paused => 3, _ => 4 };

    private static bool MayRetry(VaultAccess access) => access.Level >= AccessLevel.Write;

    private static string Inside(VaultPath path) => string.Join('/', path.Segments.Skip(1));

    private static VaultAccess? Named(IReadOnlyList<VaultAccess> vaults, string name) => vaults.FirstOrDefault(a => a.Name == name);
}
