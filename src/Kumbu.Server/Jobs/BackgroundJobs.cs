// SPDX-License-Identifier: AGPL-3.0-or-later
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
/// work whenever the list is read: nothing is recorded. Only vaults the caller opens and her session doesn't hide.
/// </summary>
public sealed class BackgroundJobs(
    RequestCaller caller, SearchIndex index, PdfAnalyses analyses, PdfAnalysisRunner pdfs, DriveIndexer drives, RekeyRunner rekeys, VaultCatalog catalog,
    IOptions<KumbuOptions> options) : IBackgroundJobs
{
    /// <summary>The files of a job named at most.</summary>
    public const int MaxFiles = 50;

    public async Task<IReadOnlyList<Job>> ListAsync(CancellationToken ct)
    {
        var vaults = await VaultsAsync(ct);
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

            if (Search(vault, name) is { } search) jobs.Add(search);
            // A reader could do nothing about it.
            if (MayRetry(access) && index.FailedIn(vault).Count is > 0 and var failed)
            {
                jobs.Add(new(JobKinds.SemanticSearch, name, JobStates.Failed, failed, NeedsYou: true));
            }

            if (waiting.GetValueOrDefault(vault.Id) is > 0 and var left)
            {
                jobs.Add(pdfs.SidecarDown
                    ? new(JobKinds.PdfText, name, JobStates.Waiting, left, Reason: JobReasons.SidecarDown)
                    : new(JobKinds.PdfText, name, pdfs.Analysing?.Vault == vault.Id ? JobStates.Running : JobStates.Waiting, left));
            }
        }

        return [.. jobs.OrderBy(Rank).ThenBy(j => j.Vault, TextOrder.Default)];
    }

    /// <summary>The files behind the job of <paramref name="kind"/> of the vault, or with <paramref name="failed"/> those that failed; null
    /// if the caller has no such vault. Empty for a job without files.</summary>
    public async Task<JobFiles?> FilesAsync(string kind, string vaultName, bool failed, CancellationToken ct)
    {
        if (await FindAsync(vaultName, ct) is not { Vault: { Pending: false } vault }) return null;
        switch (kind)
        {
            case JobKinds.SemanticSearch when failed:
                var all = index.FailedIn(vault);
                return Of([], [.. all.OrderBy(p => p.Value, TextOrder.Default).Take(MaxFiles)], all.Count);
            case JobKinds.SemanticSearch:
                return Of(index.IndexingIn(vault) is { } now ? [now] : [], index.QueueIn(vault, MaxFiles), index.QueuedIn(vault));
            case JobKinds.DriveIndex:
                var (done, next, left) = drives.Files(vault.Id, MaxFiles);
                return Of(done, next, left);
            case JobKinds.PdfText when analyses.CanAnalyse:
                return await PdfsAsync(vault, ct);
            default:
                return Of([], [], 0);
        }

        static JobFiles Of(IReadOnlyList<VaultPath> now, IReadOnlyList<VaultPath> next, int waiting) =>
            new([.. now.Select(Inside)], [.. next.Select(Inside)], Math.Max(0, waiting - next.Count));
    }

    /// <summary>Queues anew what failed to be indexed; null if the caller has no such vault, false if she may not write to it.</summary>
    public async Task<bool?> RetryAsync(string vaultName, CancellationToken ct)
    {
        if (await FindAsync(vaultName, ct) is not { } access) return null;
        if (!MayRetry(access)) return false;
        if (!access.Vault.Pending) index.RetryFailed(access.Vault);
        return true;
    }

    private Job? Search(UnlockedVault vault, string name)
    {
        var left = index.QueuedIn(vault) + (index.IndexingIn(vault) is null ? 0 : 1);
        if (left == 0 || index.Providers.Resolve(vault) is not { Driver: { } driver } provider) return null;
        // On a server without semantic search the queue is never worked off: nothing the person waits for.
        if (provider.Name == EmbeddingProviders.Internal && driver.State == SemanticState.Off && !options.Value.Search.Enabled) return null;
        // What left the vault waits to leave the index too, so more may be left than there is.
        var job = new Job(JobKinds.SemanticSearch, name, JobStates.Running, left, Math.Max(left, index.IndexableIn(vault)));
        if (index.HeldIn(vault) is { } hold)
        {
            return hold.Why == EmbeddingHoldReason.Budget
                ? job with { State = JobStates.Paused, Reason = JobReasons.Budget, Until = hold.Renews }
                : job with { Reason = JobReasons.Rate };
        }

        return driver.State switch
        {
            SemanticState.Ready => job,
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
                return null;
        }
    }

    /// <summary>The jobs name blobs: each PDF of the vault that holds one, in the order of the jobs.</summary>
    private async Task<JobFiles> PdfsAsync(UnlockedVault vault, CancellationToken ct)
    {
        var jobs = await analyses.JobsAsync(vault.Id, ct);
        var paths = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var (path, entry) in vault.Attachments)
        {
            if (EncryptedNoteStore.TryParseBlobId(entry.Attachment.Current.BlobId, out var id)) paths.TryAdd(Convert.ToBase64String(id), Inside(path));
        }

        var now = pdfs.Analysing is { } running && running.Vault == vault.Id ? running.Blob : null;
        // A blob without a path is an earlier version's, or was deleted since.
        var named = jobs.Select(j => Convert.ToBase64String(j.BlobId)).Where(paths.ContainsKey).ToList();
        var next = named.Where(b => b != now).ToList();
        return new([.. named.Where(b => b == now).Select(b => paths[b])], [.. next.Take(MaxFiles).Select(b => paths[b])], Math.Max(0, next.Count - MaxFiles));
    }

    private static int Rank(Job j) => j.NeedsYou ? 0 : j.State switch { JobStates.Running => 1, JobStates.Waiting => 2, JobStates.Paused => 3, _ => 4 };

    private static bool MayRetry(VaultAccess access) => access.Level >= AccessLevel.Write;

    private static string Inside(VaultPath path) => string.Join('/', path.Segments.Skip(1));

    private async Task<VaultAccess?> FindAsync(string name, CancellationToken ct) => (await VaultsAsync(ct)).FirstOrDefault(a => a.Name == name);

    private async Task<List<VaultAccess>> VaultsAsync(CancellationToken ct)
    {
        var hidden = await caller.HiddenIdsAsync(ct);
        return [.. (await caller.OpenVaultsAsync(ct)).Where(a => !hidden.Contains(a.Id))];
    }
}
