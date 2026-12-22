// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using Kumbu.Core.Jobs;
using Kumbu.Core.Notes;

namespace Kumbu.Core.Sh.Commands;

/// <summary><c>jobs</c> (background jobs design §6): what the server is still doing for the vaults the caller reads, and why something
/// waits. It reads; a retry or a cancel is the person's, in the web app.</summary>
public sealed class JobsCommand(INoteReader notes, IBackgroundJobs jobs) : ICommand
{
    public string Name => "jobs";

    public string Usage => "jobs [/vault]";

    public string Summary => "what the server is still working on: notes and PDFs to index, and why they wait";

    public string Help => """
        jobs [/vault]
          What the server is doing in the background, one line per job: notes and PDFs still to be indexed for
          semsearch, PDFs whose text is still being read, the index of a drive, a vault being re-encrypted.
          Each line says how much is left and, where it waits, why. A note just written is queued about
          20 seconds after its last change. Until it is indexed, rg finds it by its words.
          Nothing to do for you: it goes on by itself. Where a line says that the user is needed, tell them;
          they see it in the web app under Me › Background jobs.

          jobs
          jobs /Work
        """;

    public bool ReadsInput => false;

    public async Task<ShellResult> RunAsync(IReadOnlyList<string> args, string? input, CancellationToken ct)
    {
        if (!Options.TryParse(Name, args, [], out var options, out var error)) return error;
        if (options.Operands.Count > 1) return ShellResult.Error("jobs: too many arguments" + CommandArgs.QuoteHint);
        string? vault = null;
        if (options.Operands.Count == 1)
        {
            if (!CommandArgs.TryParsePath(Name, options.Operands[0], out var path, out var pathError)) return pathError!;
            if (path.Segments.Count > 1) return ShellResult.Error("jobs: give a vault, e.g. jobs /Work");
            if (!path.IsRoot)
            {
                vault = path.Segments[0];
                if (!(await notes.ListVaultsAsync(ct)).Contains(vault)) return ShellResult.Error($"jobs: {path.Value}: No such vault");
            }
        }

        var lines = (await jobs.ListAsync(ct)).Where(j => vault is null || j.Vault == vault).Select(Line).ToList();
        return ShellResult.Ok(lines.Count == 0 ? "Nothing is running or waiting." : string.Join('\n', lines));
    }

    private static string Line(Job j)
    {
        var what = j.Kind switch
        {
            JobKinds.SemanticSearch when j.State == JobStates.Failed => $"semantic search: {Files(j.Left)} couldn't be indexed",
            JobKinds.SemanticSearch => $"semantic search: {Files(j.Left)} left to index",
            JobKinds.PdfText => $"reading PDFs: {Count(j.Left, "PDF")} left",
            JobKinds.DriveIndex => "indexing the drive" + (j is { Left: { } left, Total: { } total } ? $": {N(total - left)} of {Files(total)} done" : ""),
            JobKinds.ReEncryption => "re-encrypting the vault",
            JobKinds.PdfNotes => $"turning a PDF into notes" + (j is { Left: { } left, Total: { } total } ? $": {N(total - left)} of {Count(total, "page")} read" : ""),
            _ => j.Kind,
        };
        return $"/{j.Vault}  {what}{Why(j)}{(j.NeedsYou ? "; the user is needed: Me › Background jobs in the web app" : "")}";
    }

    private static string Why(Job j) => j.Reason switch
    {
        null => j.State == JobStates.Waiting ? "; waits for its turn" : "",
        JobReasons.Budget => "; paused, this month's budget is used up" + (j.Until is { } day ? $", until {day.ToString("d MMMM", CultureInfo.InvariantCulture)}" : ""),
        JobReasons.Rate => "; slowly, as the server limits the tokens per minute",
        JobReasons.ProviderDown => "; waits, as the embedding model or its provider doesn't answer",
        JobReasons.KeyRefused => "; stopped, the embedding provider refused the owner's key",
        JobReasons.Settling => "; queued about 20 seconds after the last change",
        JobReasons.ModelPreparing => "; waits for the embedding model to load",
        JobReasons.SidecarDown => "; waits, as the PDF reader doesn't answer",
        JobReasons.NextCheck => "; goes on at the drive's next check, within 15 minutes",
        JobReasons.Retry => "; failed, tried again soon",
        JobReasons.Unauthorised => "; stopped, the drive's server refused the password",
        JobReasons.OutOfSpace => "; stopped, the storage limit is reached",
        var other => $"; {j.State} ({other})",
    };

    private static string Files(int? n) => Count(n, "file");

    private static string Count(int? n, string thing) => $"{N(n ?? 0)} {thing}{(n == 1 ? "" : "s")}";

    private static string N(int n) => n.ToString("N0", CultureInfo.InvariantCulture);
}
