// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Jobs;
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>sh jobs</c> (background jobs design §6) over a fake port: what it prints of the server's jobs.</summary>
public class JobsCommandTests
{
    private sealed class FakeJobs(params Job[] jobs) : IBackgroundJobs
    {
        public Task<IReadOnlyList<Job>> ListAsync(CancellationToken ct) => Task.FromResult<IReadOnlyList<Job>>(jobs);
    }

    private static Task<ShellResult> Run(string line, params Job[] jobs)
    {
        var store = new InMemoryNoteStore();
        store.AddVault("Work");
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        var shell = new Shell(store, new NoteWriter(store, time, new FixedCaller(Writers.Dev)), new NoteMover(store, time, new FixedCaller(Writers.Dev)), jobs: new FakeJobs(jobs));
        return shell.RunAsync(line, CancellationToken.None);
    }

    [Fact]
    public async Task It_says_what_each_job_does_how_much_is_left_and_why_it_waits()
    {
        var result = await Run("jobs",
            new(JobKinds.SemanticSearch, "Garden", JobStates.Failed, 1, NeedsYou: true),
            new(JobKinds.DriveIndex, "Cloud", JobStates.Failed, Reason: JobReasons.Unauthorised, NeedsYou: true),
            new(JobKinds.SemanticSearch, "Work", JobStates.Running, 1240, 3000),
            new(JobKinds.DriveIndex, "NAS", JobStates.Running, 892, 1204, JobReasons.Rate),
            new(JobKinds.PdfText, "Work", JobStates.Waiting, 2, Reason: JobReasons.SidecarDown),
            new(JobKinds.ReEncryption, "Diary", JobStates.Waiting),
            new(JobKinds.SemanticSearch, "Books", JobStates.Paused, 40, 90, JobReasons.Budget, new DateOnly(2027, 1, 1)),
            new(JobKinds.SemanticSearch, "Draft", JobStates.Waiting, 1, 4, JobReasons.Settling),
            new(JobKinds.SemanticSearch, "Own", JobStates.Paused, 2, 4, JobReasons.KeyRefused, NeedsYou: true),
            new(JobKinds.PdfNotes, "Work", JobStates.Running, 18, 86, Path: "Manuals/Pump.pdf"));

        Assert.False(result.IsError);
        Assert.Equal(
            """
            /Garden  semantic search: 1 file couldn't be indexed; the user is needed: Me › Background jobs in the web app
            /Cloud  indexing the drive; stopped, the drive's server refused the password; the user is needed: Me › Background jobs in the web app
            /Work  semantic search: 1,240 files left to index
            /NAS  indexing the drive: 312 of 1,204 files done; slowly, as the server limits the tokens per minute
            /Work  reading PDFs: 2 PDFs left; waits, as the PDF reader doesn't answer
            /Diary  re-encrypting the vault; waits for its turn
            /Books  semantic search: 40 files left to index; paused, this month's budget is used up, until 1 January
            /Draft  semantic search: 1 file left to index; queued about 20 seconds after the last change
            /Own  semantic search: 2 files left to index; stopped, the embedding provider refused the owner's key; the user is needed: Me › Background jobs in the web app
            /Work  turning a PDF into notes: 68 of 86 pages read
            """, result.Output);
    }

    [Fact]
    public async Task A_vault_narrows_it_and_one_that_isnt_there_is_an_error()
    {
        Job[] jobs = [new(JobKinds.SemanticSearch, "Other", JobStates.Running, 3, 9)];

        Assert.StartsWith("/Other  ", (await Run("jobs /", jobs)).Output);
        const string vault = "Work";
        Assert.Equal("Nothing is running or waiting.", (await Run($"jobs /{vault}", jobs)).Output);
        Assert.Equal((true, "jobs: /Nowhere: No such vault"), ((await Run("jobs /Nowhere", jobs)) is var r ? (r.IsError, r.Output) : default));
        Assert.True((await Run($"jobs /{vault}/Notes", jobs)).IsError);
        Assert.True((await Run("jobs /a /b", jobs)).IsError);
    }

    [Fact]
    public async Task With_nothing_to_do_it_says_so() =>
        Assert.Equal("Nothing is running or waiting.", (await Run("jobs")).Output);
}
