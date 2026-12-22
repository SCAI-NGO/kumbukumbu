// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json.Serialization;

namespace Kumbu.Core.Jobs;

/// <summary>What a background job does (background jobs design §2).</summary>
public static class JobKinds
{
    public const string SemanticSearch = "semantic-search", PdfText = "pdf-text", DriveIndex = "drive-index", ReEncryption = "re-encryption", PdfNotes = "pdf-notes";
}

public static class JobStates
{
    /// <summary><see cref="Waiting"/> goes on by itself soon; <see cref="Paused"/> doesn't for now.</summary>
    public const string Running = "running", Waiting = "waiting", Paused = "paused", Failed = "failed", Done = "done";
}

/// <summary>Why a job waits, goes slowly or stopped. The jobs a person starts add their own.</summary>
public static class JobReasons
{
    public const string Budget = "budget", Rate = "rate", ProviderDown = "provider-down", ModelPreparing = "model-preparing", SidecarDown = "sidecar-down",
        KeyRefused = "key-refused", Settling = "settling", NextCheck = "next-check", Retry = "retry", Unauthorised = "unauthorised", OutOfSpace = "out-of-space";
}

/// <summary>Where a job leads: <c>kind</c> is <c>draft</c> or <c>note</c> for what a finished one left, <c>job</c> for the page of one
/// that isn't, <c>url</c> its route in the web app.</summary>
public sealed record JobResult(string Kind, string Url);

/// <summary>
/// One background job. <c>vault</c>: the caller's name for it. <c>path</c>: the file inside the vault it is about, for a job about
/// one. <c>left</c> of <c>total</c> files or pages are still to do; <c>total</c> is null where the whole isn't known, both where nothing is
/// counted. A failed <c>semantic-search</c> counts the files that failed in <c>left</c>. <c>until</c>: the day a <c>budget</c> starts anew.
/// <c>needsYou</c>: nothing goes on unless the person acts.
/// </summary>
public sealed record Job(
    string Kind, string Vault, string State, int? Left = null, int? Total = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Reason = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateOnly? Until = null,
    bool NeedsYou = false,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Id = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Path = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] DateTimeOffset? EndedAt = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] JobResult? Result = null,
    bool Resumable = false);

/// <summary>The background jobs of the vaults the caller sees; a shell without a server has none (<see cref="NoBackgroundJobs"/>).</summary>
public interface IBackgroundJobs
{
    /// <summary>What needs the person first, then what runs, waits and is paused; within each by vault.</summary>
    Task<IReadOnlyList<Job>> ListAsync(CancellationToken ct);
}

public sealed class NoBackgroundJobs : IBackgroundJobs
{
    public static readonly NoBackgroundJobs Instance = new();

    public Task<IReadOnlyList<Job>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<Job>>([]);
}
