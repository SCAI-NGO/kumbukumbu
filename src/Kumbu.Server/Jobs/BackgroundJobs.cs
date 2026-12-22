// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Jobs;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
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
/// The background jobs of the vaults the caller sees (background jobs design; ADR 0216), asked of the parts of the server that do the
/// work whenever the list is read: nothing is recorded. Only vaults the caller opens and her session doesn't hide, and no file that is
/// hidden from the caller (ADR 0148), not even in a count.
/// </summary>
public sealed class BackgroundJobs(
    RequestCaller caller, EncryptedNoteStore store, SearchIndex index, PdfAnalyses analyses, PdfAnalysisRunner pdfs, DriveIndexer drives, RekeyRunner rekeys, VaultCatalog catalog,
    IOptions<KumbuOptions> options) : IBackgroundJobs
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
                if (await DriveAsync(vault, name, ct) is { } drive) jobs.Add(drive);
                continue;
            }

            if (Search(access) is { } search) jobs.Add(search);
            // A reader could do nothing about it.
            if (MayRetry(access) && index.FailedIn(vault).Count(p => Shows(access, p)) is > 0 and var failed)
            {
                jobs.Add(new(JobKinds.SemanticSearch, name, JobStates.Failed, failed, NeedsYou: true));
            }

            if (waiting.GetValueOrDefault(vault.Id) is > 0 and var left)
            {
                var running = pdfs.Analysing?.Vault == vault.Id;
                if (store.MayHide)
                {
                    var (now, next) = await PdfsAsync(access, ct);
                    (left, running) = (now.Count + next.Count, now.Count > 0);
                    if (left == 0) continue;
                }

                jobs.Add(pdfs.SidecarDown
                    ? new(JobKinds.PdfText, name, JobStates.Waiting, left, Reason: JobReasons.SidecarDown)
                    : new(JobKinds.PdfText, name, running ? JobStates.Running : JobStates.Waiting, left));
            }
        }

        return [.. jobs.OrderBy(Rank).ThenBy(j => j.Vault, TextOrder.Default)];
    }

    /// <summary>The files behind the job of <paramref name="kind"/> of the vault, or with <paramref name="failed"/> those that failed; null
    /// if the caller has no such vault. Empty for a job without files.</summary>
    public async Task<JobFiles?> FilesAsync(string kind, string vaultName, bool failed, CancellationToken ct)
    {
        if (await FindAsync(vaultName, ct) is not { Vault: { Pending: false } vault } access) return null;
        switch (kind)
        {
            case JobKinds.SemanticSearch when failed:
                return Of([], [.. index.FailedIn(vault).OrderBy(p => p.Value, TextOrder.Default)]);
            case JobKinds.SemanticSearch:
                return Of(index.IndexingIn(vault) is { } indexing ? [indexing] : [], [.. index.QueueIn(vault), .. index.SettlingIn(vault)]);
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
        if (await FindAsync(vaultName, ct) is not { } access) return null;
        if (!MayRetry(access)) return false;
        if (!access.Vault.Pending) index.RetryFailed(access.Vault);
        return true;
    }

    private Job? Search(VaultAccess access)
    {
        var vault = access.Vault;
        var indexing = index.IndexingIn(vault) is { } now && Shows(access, now);
        var queued = store.MayHide ? index.QueueIn(vault).Count(p => Shows(access, p)) : index.QueuedIn(vault);
        var left = queued + (indexing ? 1 : 0) + index.SettlingIn(vault).Count(p => Shows(access, p));
        if (left == 0 || index.Providers.Resolve(vault) is not { Driver: { } driver } provider) return null;
        // On a server without semantic search the queue is never worked off: nothing the person waits for.
        if (provider.Name == EmbeddingProviders.Internal && driver.State == SemanticState.Off && !options.Value.Search.Enabled) return null;
        // What left the vault waits to leave the index too, so more may be left than there is.
        var job = new Job(JobKinds.SemanticSearch, access.Name, JobStates.Running, left, Math.Max(left, index.IndexableIn(vault).Count(p => Shows(access, p))));
        if (queued == 0 && !indexing) return job with { State = JobStates.Waiting, Reason = JobReasons.Settling };
        if (index.HeldIn(vault) is { } hold)
        {
            return hold.Why == EmbeddingHoldReason.Budget
                ? job with { State = JobStates.Paused, Reason = JobReasons.Budget, Until = hold.Renews }
                : job with { Reason = JobReasons.Rate };
        }

        return driver.IndexState switch
        {
            SemanticState.Ready => job,
            // Her own key, which TensorX refuses until she replaces it.
            SemanticState.Off when vault.EmbeddingProvider == Byok.Provider && vault.EmbeddingKey is { } key && index.Providers.Byok?.RefusedAt(key) is not null =>
                job with { State = JobStates.Paused, Reason = JobReasons.KeyRefused, NeedsYou = access.IsOwner },
            SemanticState.Preparing => job with { State = JobStates.Waiting, Reason = JobReasons.ModelPreparing },
            _ => job with { State = JobStates.Waiting, Reason = JobReasons.ProviderDown },
        };
    }

    private async Task<Job?> DriveAsync(UnlockedVault vault, string name, CancellationToken ct)
    {
        if (drives.Progress(vault.Id) is { } progress)
        {
            var job = new Job(JobKinds.DriveIndex, name, JobStates.Running, progress.Total - progress.Done, progress.Total);
            return await index.HoldAsync(vault, ct) is { Why: EmbeddingHoldReason.Rate } ? job with { Reason = JobReasons.Rate } : job;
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
                return drives.LeftFor(vault.Id) is > 0 and var left ? new(JobKinds.DriveIndex, name, JobStates.Waiting, left, Reason: JobReasons.NextCheck) : null;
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

    private async Task<VaultAccess?> FindAsync(string name, CancellationToken ct) => (await caller.OpenVaultsAsync(ct)).FirstOrDefault(a => a.Name == name);
}
