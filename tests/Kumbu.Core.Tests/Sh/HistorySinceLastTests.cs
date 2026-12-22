// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>history &lt;folder&gt; --since last</c> (ADR 0129): what others wrote since this key's previous call.</summary>
public sealed class HistorySinceLastTests
{
    private static readonly FixedCaller Agent = new("claude") { Reference = WriterRef.ForOwner(WriterRef.Agent, "k1") };
    private static readonly FixedCaller Person = new("Brita", Human: true) { Reference = WriterRef.ForOwner(WriterRef.Session, null) };

    private readonly InMemoryNoteStore _store = new(("/Demo/plan.md", "a\n"), ("/Demo/old.md", "o\n"), ("/Ideas/i.md", "i\n"));
    private readonly FakeTimeProvider _time = new(new DateTime(2026, 12, 7, 20, 0, 0, DateTimeKind.Utc));
    private readonly MemoryCursors _cursors = new();
    private readonly Shell _sh;
    private readonly NoteWriter _agent;
    private readonly NoteWriter _person;

    public HistorySinceLastTests()
    {
        _agent = new NoteWriter(_store, _time, Agent);
        _person = new NoteWriter(_store, _time, Person);
        _sh = new Shell(_store, _agent, new NoteMover(_store, _time, Agent), cursors: _cursors);
    }

    private sealed class MemoryCursors : IHistoryCursors
    {
        public Dictionary<string, DateTime> At { get; } = [];

        public Task<HistoryCursor> MoveAsync(VaultPath path, DateTime now, CancellationToken ct)
        {
            var previous = At.TryGetValue(path.Value, out var at) ? at : (DateTime?)null;
            At[path.Value] = now;
            return Task.FromResult(new HistoryCursor(true, previous));
        }
    }

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private Task<ShellResult> Run(string line) => _sh.RunAsync(line, CancellationToken.None);

    private async Task Write(NoteWriter writer, string path, string content)
    {
        var note = await _store.GetAsync(P(path), CancellationToken.None);
        Assert.False((await writer.WriteAsync(path, content, note is null ? null : note.Version, CancellationToken.None)).IsError);
    }

    [Fact]
    public async Task A_version_whose_predecessor_is_gone_shows_no_line_counts()
    {
        await Write(_person, "/Demo/plan.md", "left by the person\n");
        for (var i = 0; i < 12; i++)
        {
            _time.Advance(TimeSpan.FromHours(1));
            await Write(_agent, "/Demo/plan.md", string.Concat(Enumerable.Repeat("line\n", 20 + i)));
        }

        var lines = (await Run("history /Demo")).Output.Split('\n').Where(l => l.Contains("/Demo/plan.md", StringComparison.Ordinal)).ToList();

        Assert.Contains("(earlier version gone)", Assert.Single(lines, l => !l.Contains(" -", StringComparison.Ordinal)), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_first_call_lists_the_latest_writes_and_starts_the_cursor()
    {
        var first = await Run("history /Demo --since last");

        Assert.False(first.IsError);
        Assert.Contains("/Demo/plan.md", first.Output, StringComparison.Ordinal);
        Assert.Contains("first call", first.Notice, StringComparison.Ordinal);
        Assert.Equal(_time.GetUtcNow().UtcDateTime, _cursors.At["/Demo"]);
    }

    [Fact]
    public async Task The_next_call_lists_only_what_others_wrote_since()
    {
        await Run("history /Demo --since last");
        _time.Advance(TimeSpan.FromHours(1));
        await Write(_person, "/Demo/plan.md", "a\nb\n");
        await Write(_agent, "/Demo/old.md", "o\np\n");

        var next = await Run("history /Demo --since last");

        Assert.False(next.IsError);
        Assert.Contains("Brita", next.Output, StringComparison.Ordinal);
        Assert.Contains("/Demo/plan.md", next.Output, StringComparison.Ordinal);
        Assert.DoesNotContain("/Demo/old.md", next.Output, StringComparison.Ordinal);
        Assert.Null(next.Notice);
    }

    [Fact]
    public async Task Nothing_new_says_since_when()
    {
        await Run("history /Demo --since last");
        _time.Advance(TimeSpan.FromMinutes(5));

        var next = await Run("history /Demo --since last");

        Assert.Equal("(no writes by others below /Demo since 2026-12-07 20:00 UTC)", next.Output);
    }

    [Fact]
    public async Task Each_folder_keeps_its_own_cursor()
    {
        await Run("history /Demo --since last");
        _time.Advance(TimeSpan.FromHours(1));
        await Write(_person, "/Ideas/i.md", "i\nj\n");
        await Run("history /Demo --since last");

        var ideas = await Run("history /Ideas --since last");

        Assert.Contains("/Ideas/i.md", ideas.Output, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_single_note_is_refused()
    {
        var result = await Run("history /Demo/plan.md --since last");

        Assert.True(result.IsError);
        Assert.Contains("folder or vault", result.Output, StringComparison.Ordinal);
        Assert.Empty(_cursors.At);
    }

    [Fact]
    public async Task Without_a_cursor_it_says_who_has_one()
    {
        var sh = new Shell(_store, _person, new NoteMover(_store, _time, Person));

        var result = await sh.RunAsync("history /Demo --since last", CancellationToken.None);

        Assert.True(result.IsError);
        Assert.Contains("per API key or connected app", result.Output, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_folder_that_isnt_there_starts_no_cursor()
    {
        var result = await Run("history /Demo/nothing --since last");

        Assert.True(result.IsError);
        Assert.Empty(_cursors.At);
    }
}
