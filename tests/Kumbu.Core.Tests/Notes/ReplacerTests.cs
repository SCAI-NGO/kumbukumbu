// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Notes;

/// <summary>The replace tool (preview, plan, apply) and edit's replace_all.</summary>
public class ReplacerTests
{
    private readonly InMemoryNoteStore _store = new(
        ("/Work/a.md", "Hecate is the plan.\nHecates are many. Hecate!\n"),
        ("/Work/sub/b.md", "About Hecate.\n"),
        ("/Work/c.md", "nothing here\n"),
        ("/Ideas/d.md", "Hecate elsewhere\n"));

    private readonly FakeTimeProvider _time = new(InMemoryNoteStore.Seeded.AddDays(1));
    private readonly Plans _plans = new();
    private readonly Replacer _replacer;

    public ReplacerTests() => _replacer = new Replacer(_store, _time, _plans, new FixedCaller(Writers.Dev));

    private static CancellationToken Ct => CancellationToken.None;

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private async Task<string> Content(string path) => (await _store.ReadAsync(P(path), Ct))!;

    private Task<ShellResult> Run(string path, string oldText, string newText, bool word = false, string? plan = null) =>
        _replacer.RunAsync(path, oldText, newText, word, plan, Ct);

    private static string Plan(ShellResult preview) =>
        preview.Output.Split('\n').Single(l => l.StartsWith("plan: ", StringComparison.Ordinal))["plan: ".Length..];

    [Fact]
    public async Task Replace_gives_its_message_to_every_note()
    {
        var preview = await Run("/Work", "Hecate", "Selene");
        var applied = await _replacer.RunAsync("/Work", "Hecate", "Selene", false, Plan(preview), Ct, message: "renamed the goddess");

        Assert.False(applied.IsError);
        Assert.Equal("renamed the goddess", (await _store.GetAsync(P("/Work/a.md"), Ct))!.Message);
        Assert.Equal("renamed the goddess", (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!.Message);
    }

    [Fact]
    public async Task PreviewListsEveryNoteAndWritesNothing()
    {
        var preview = await Run("/Work", "Hecate", "Selene");

        Assert.False(preview.IsError);
        var lines = preview.Output.Split('\n');
        Assert.Equal(
            """
            4 occurrences of "Hecate" in 2 notes below /Work, to become "Selene":
              /Work/a.md      3
              /Work/sub/b.md  1

            /Work/a.md:1: [-Hecate-]{+Selene+} is the plan.
            /Work/a.md:2: [-Hecate-]{+Selene+}s are many. Hecate!
            /Work/a.md:2: Hecates are many. [-Hecate-]{+Selene+}!
            /Work/sub/b.md:1: About [-Hecate-]{+Selene+}.

            """,
            string.Join('\n', lines[..^2]));
        Assert.Equal(VersionToken.Of(Lines.Join(lines[..^2])).Length, Plan(preview).Length);
        Assert.Equal("Hecate is the plan.\nHecates are many. Hecate!\n", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task ApplyChangesExactlyThePreviewedNotesWithAMarkedHistoryEntry()
    {
        var preview = await Run("/Work", "Hecate", "Selene", word: true);
        Assert.Contains("3 occurrences", preview.Output);

        var applied = await Run("/Work", "Hecate", "Selene", word: true, plan: Plan(preview));

        Assert.Equal(ShellResult.Ok("replaced 3 occurrences in 2 notes"), applied with { Versions = null });
        Assert.Equal(["/Work/a.md", "/Work/sub/b.md"], applied.Versions!.Select(v => v.Path).Order());
        Assert.Equal("Selene is the plan.\nHecates are many. Selene!\n", await Content("/Work/a.md"));
        Assert.Equal("About Selene.\n", await Content("/Work/sub/b.md"));
        Assert.Equal("Hecate elsewhere\n", await Content("/Ideas/d.md"));
        var note = (await _store.GetAsync(P("/Work/a.md"), Ct))!;
        Assert.Equal("dev (replace)", note.LastWriter);
        Assert.NotNull(note.Changeset);
        Assert.Equal("Hecate is the plan.\nHecates are many. Hecate!\n", note.History[0].Content);
    }

    [Fact]
    public async Task APlanWorksOnce()
    {
        var plan = Plan(await Run("/Work/sub/b.md", "Hecate", "Selene"));
        Assert.False((await Run("/Work/sub/b.md", "Hecate", "Selene", plan: plan)).IsError);

        Assert.Equal(
            ShellResult.Error($"replace: plan {plan} was already applied at 12:00 UTC (replaced 1 occurrence in 1 note); a plan is applied once"),
            await Run("/Work/sub/b.md", "Hecate", "Selene", plan: plan));
    }

    [Fact]
    public async Task AFailedPlanSaysWhyAndStaysUsed()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        var b = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        await _store.TryReplaceAsync(b, NoteWriter.Next(b, "About Hecate, changed.\n", "other", WriterRef.Server, _time.GetUtcNow().UtcDateTime), Ct);
        await Run("/Work", "Hecate", "Selene", plan: plan);

        Assert.Equal(
            ShellResult.Error($"replace: plan {plan} failed at 12:00 UTC: /Work/sub/b.md changed since the preview; preview again"),
            await Run("/Work", "Hecate", "Selene", plan: plan));
    }

    [Fact]
    public async Task ASeriesOfReplacesKeepsTheStateBeforeThem()
    {
        foreach (var (from, to) in new[] { ("Hecate", "Selene"), ("Selene", "Luna"), ("Luna", "Janus") })
        {
            var plan = Plan(await Run("/Work/sub/b.md", from, to));
            Assert.False((await Run("/Work/sub/b.md", from, to, plan: plan)).IsError);
            _time.Advance(TimeSpan.FromMinutes(1));
        }

        var note = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        Assert.Equal("About Janus.\n", note.Content);
        Assert.Equal(["About Hecate.\n"], note.History.Select(h => h.Content));
    }

    [Fact]
    public async Task PreviewWarnsAboutLinksThatWouldLeadNowhereAndNamesTheNote()
    {
        var store = new InMemoryNoteStore(
            ("/Work/projects/Hecate.md", "# Hecate\n"),
            ("/Work/projects/Hecate Retro.md", "# Retro\n"),
            ("/Work/log.md", "See [[Hecate]], [[Hecate Retro#Bad|the retro]] and [[Hecate|it]].\nHecate shipped.\n"));

        var preview = await new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev)).RunAsync("/Work/log.md", "Hecate", "Janus", false, null, Ct);

        Assert.Contains(
            """
            Named after "Hecate": /Work/projects/Hecate Retro.md, /Work/projects/Hecate.md
            Read them before applying: a sentence can depend on the name without containing it. To rename one, mv it first.

            3 occurrences inside [[links]]; after the replace:
            3 links would lead nowhere or be ambiguous:
              /Work/log.md:1: [[Hecate]] → [[Janus]]: no such note (now /Work/projects/Hecate.md)
              /Work/log.md:1: [[Hecate Retro#Bad|the retro]] → [[Janus Retro#Bad|the retro]]: no such note (now /Work/projects/Hecate Retro.md)
              /Work/log.md:1: [[Hecate|it]] → [[Janus|it]]: no such note (now /Work/projects/Hecate.md)
            To rename a note, mv it first: that rewrites its links, and this replace then leaves them alone.
            """,
            preview.Output);
    }

    [Fact]
    public async Task PreviewWarnsAboutLinksThatWouldLeadToAnotherNote()
    {
        var store = new InMemoryNoteStore(
            ("/Work/Hecate.md", "h\n"), ("/Work/myth/Janus.md", "the god\n"), ("/Work/log.md", "[[Hecate]] and [[x|Hecate]]\n"));

        var preview = await new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev)).RunAsync("/Work/log.md", "Hecate", "Janus", false, null, Ct);

        Assert.Contains(
            """
            2 occurrences inside [[links]]; after the replace:
            1 link would lead to another note:
              /Work/log.md:1: [[Hecate]] → [[Janus]]: to /Work/myth/Janus.md (now /Work/Hecate.md)
            """,
            preview.Output);
    }

    [Fact]
    public async Task LinksThatStillLeadToTheSameNoteAreOnlyCounted()
    {
        var store = new InMemoryNoteStore(("/Work/x.md", "x\n"), ("/Work/log.md", "[[x|Hecate]] and [[x#Hecate]]\n"));

        var preview = await new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev)).RunAsync("/Work/log.md", "Hecate", "Janus", false, null, Ct);

        Assert.Contains("2 occurrences inside [[links]]; each still leads to the same note afterwards.", preview.Output);
        Assert.DoesNotContain("Named after", preview.Output);
    }

    [Fact]
    public async Task MoreThanFiveNotesNameTheWayToEveryLine()
    {
        var store = new InMemoryNoteStore([.. Enumerable.Range(0, 7).Select(i => ($"/Work/n{i}.md", "it's here\n"))]);

        var preview = await new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev)).RunAsync("/Work", "it's", "it is", true, null, Ct);

        Assert.Contains("… excerpts of the first 5 notes only; every line: rg -n -F -w 'it'\\''s' /Work", preview.Output);
    }

    [Fact]
    public async Task APlanExpiresAfterAnHour()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        _time.Advance(TimeSpan.FromMinutes(61));

        Assert.StartsWith("replace: unknown or expired plan", (await Run("/Work", "Hecate", "Selene", plan: plan)).Output);
    }

    [Fact]
    public async Task ANoteChangedSincePreviewStopsTheWholeApply()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        var b = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        await _store.TryReplaceAsync(b, NoteWriter.Next(b, "About Hecate, changed.\n", "other", WriterRef.Server, _time.GetUtcNow().UtcDateTime), Ct);

        var applied = await Run("/Work", "Hecate", "Selene", plan: plan);

        Assert.Equal(ShellResult.Error("replace: nothing was replaced: /Work/sub/b.md changed since the preview; preview again"), applied);
        Assert.Equal("Hecate is the plan.\nHecates are many. Hecate!\n", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task ANoteRemovedSincePreviewStopsTheApply()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        await _store.TryTrashAsync((await _store.GetAsync(P("/Work/sub/b.md"), Ct))!, Writers.Dev, WriterRef.Server, _time.GetUtcNow().UtcDateTime, Ct);

        Assert.True((await Run("/Work", "Hecate", "Selene", plan: plan)).IsError);
        Assert.StartsWith("Hecate", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task ANoteAddedSincePreviewIsNotTouched()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        await _store.TryCreateAsync(new StoredNote(P("/Work/new.md"), "Hecate new\n", 1, Writers.Dev, InMemoryNoteStore.Seeded, [], Ref: WriterRef.Server), Ct);

        Assert.Equal("replaced 4 occurrences in 2 notes", (await Run("/Work", "Hecate", "Selene", plan: plan)).Output);
        Assert.Equal("Hecate new\n", await Content("/Work/new.md"));
    }

    [Fact]
    public async Task ARaceAtCommitStopsTheApply()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));
        _store.Interfere = n => n with { Content = "someone else\n" };

        Assert.True((await Run("/Work", "Hecate", "Selene", plan: plan)).IsError);
        Assert.Equal("About Hecate.\n", await Content("/Work/sub/b.md"));
    }

    [Fact]
    public async Task APlanBelongsToItsCall()
    {
        var plan = Plan(await Run("/Work", "Hecate", "Selene"));

        Assert.StartsWith("replace: this plan was made for a call with another", (await Run("/Work", "Hecate", "Luna", plan: plan)).Output);
        // Still valid for the right call.
        Assert.False((await Run("/Work", "Hecate", "Selene", plan: plan)).IsError);
    }

    [Fact]
    public async Task TooManyMatchesForOnePreview()
    {
        var store = new InMemoryNoteStore([.. Enumerable.Range(0, 2000).Select(i => ($"/Big/folder-with-a-long-name/note-{i:D4}.md", "x Hecate\n"))]);
        var result = await new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev)).RunAsync("/Big", "Hecate", "Selene", false, null, Ct);

        Assert.Equal(ShellResult.Error("replace: 2000 matches in 2000 notes, too many for one preview; narrow the path"), result);
    }

    [Theory]
    [InlineData("/", "Hecate", "Selene", "replace: works within one vault; give a vault, a folder or a note, e.g. /Work")]
    [InlineData("/Work/a.md#X", "Hecate", "Selene", "replace: works on whole notes; to change one section, use edit")]
    [InlineData("/Work", "", "Selene", "replace: old_text is empty")]
    [InlineData("/Work", "Hecate", "Hecate", "replace: old_text and new_text are the same")]
    [InlineData("/Work/nope", "Hecate", "Selene", "replace: /Work/nope: No such file or directory")]
    public async Task Errors(string path, string oldText, string newText, string error) =>
        Assert.Equal(ShellResult.Error(error), await Run(path, oldText, newText));

    [Fact]
    public async Task NoOccurrences() =>
        Assert.StartsWith("no occurrences of \"Luna\"", (await Run("/Work", "Luna", "Selene")).Output);

    [Theory]
    [InlineData("Hecate Hecates _Hecate Hecate.", "Hecate", true, new[] { 0, 23 })]
    [InlineData("aaaa", "aa", false, new[] { 0, 2 })]
    [InlineData("Hécate", "cate", true, new int[0])]
    public void MatchesAreNonOverlappingAndRespectWords(string text, string value, bool word, int[] expected) =>
        Assert.Equal(expected, Replacer.Matches(text, value, word));

    // --- regex, ignore case and the structured preview ---

    private static readonly ReplaceOptions RegexOn = new(Word: false, Regex: true, IgnoreCase: false);

    private Replacer For(params (string Path, string Content)[] notes) =>
        new(new InMemoryNoteStore(notes), _time, _plans, new FixedCaller(Writers.Dev));

    private static async Task<ReplacePreview> Preview(Replacer replacer, string path, string find, string? replacement, ReplaceOptions options)
    {
        var (preview, error) = await replacer.PreviewAsync(path, find, replacement, options, Ct);
        Assert.Null(error);
        return preview!;
    }

    private static async Task<string> ApplyOne(string content, string find, string replacement, ReplaceOptions options)
    {
        var store = new InMemoryNoteStore(("/Work/n.md", content));
        var replacer = new Replacer(store, new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1)), new Plans(), new FixedCaller(Writers.Dev));
        var preview = await Preview(replacer, "/Work/n.md", find, replacement, options);
        var (result, error, _) = await replacer.ApplyAsync("/Work/n.md", find, replacement, options, preview.Plan!, null, null, Ct);
        Assert.Null(error);
        Assert.Equal(1, result!.Notes);
        return (await store.ReadAsync(P("/Work/n.md"), Ct))!;
    }

    private async Task<string> PreviewError(Replacer replacer, string find, string? replacement, ReplaceOptions options)
    {
        var (preview, error) = await replacer.PreviewAsync("/Work", find, replacement, options, Ct);
        Assert.Null(preview);
        return error!.Output;
    }

    [Fact]
    public async Task Regex_replaces_with_groups() =>
        Assert.Equal("2024 Hecate, 2025 Hecate", await ApplyOne("Hecate 2024, Hecate 2025", @"Hecate (\d+)", "$1 Hecate", RegexOn));

    [Fact]
    public async Task Regex_named_groups_use_javascript_syntax() =>
        Assert.Equal("[2024]", await ApplyOne("2024", @"(?<y>\d{4})", "[$<y>]", RegexOn));

    [Fact]
    public async Task Regex_refuses_dotnet_only_replacement_syntax() =>
        Assert.Contains("$<name>", await PreviewError(For(("/Work/n.md", "2024\n")), @"(?<y>\d{4})", "${y}", RegexOn));

    [Fact]
    public async Task Regex_keeps_the_whole_match_and_dollars() =>
        Assert.Equal("<2024> $ $0", await ApplyOne("2024", @"\d+", "<$&> $$ $0", RegexOn));

    [Fact]
    public async Task Literal_replacement_keeps_dollars() =>
        Assert.Equal("$1 is the plan.", await ApplyOne("Hecate is the plan.", "Hecate", "$1", new ReplaceOptions(false, false, false)));

    [Fact]
    public async Task Ignore_case_matches_unicode()
    {
        var preview = await Preview(For(("/Work/n.md", "Über über")), "/Work", "über", "uber", new ReplaceOptions(false, false, IgnoreCase: true));

        Assert.Equal(2, preview.Total);
        Assert.Equal(["Über", "über"], preview.Notes[0].Matches.Select(m => m.LineText[m.Start..m.End]));
    }

    [Fact]
    public async Task Ignore_case_allows_a_replacement_that_differs_only_in_case() =>
        Assert.Equal("über über", await ApplyOne("Über über", "über", "über", new ReplaceOptions(false, false, IgnoreCase: true)));

    [Fact]
    public async Task Regex_caret_is_per_line_and_empty_matches_insert() =>
        Assert.Equal("> a\n> b", await ApplyOne("a\nb", "^", "> ", RegexOn));

    [Fact]
    public async Task Regex_word_wraps_in_boundaries()
    {
        var preview = await Preview(For(("/Work/n.md", "cat cats")), "/Work", "cat", "dog", RegexOn with { Word = true });

        Assert.Equal(1, preview.Total);
        Assert.Equal(new ReplaceMatch(1, "cat cats", 0, 3, "dog"), preview.Notes[0].Matches.Single());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Word_counts_only_decimal_digits_as_word_characters(bool regex)
    {
        // "²" is a number but no decimal digit: char.IsLetterOrDigit, the literal rule, lets it end a word.
        var preview = await Preview(For(("/Work/n.md", "Kumbu² and Kumbu2")), "/Work", "Kumbu", null, new ReplaceOptions(Word: true, regex, false));

        Assert.Equal(new ReplaceMatch(1, "Kumbu² and Kumbu2", 0, 5, ""), preview.Notes[0].Matches.Single());
    }

    [Fact]
    public async Task Preview_shows_a_window_of_a_long_line()
    {
        var line = new string('x', 200) + "Hecate" + new string('y', 200);
        var preview = await Preview(For(("/Work/n.md", "short Hecate\n" + line + "\n")), "/Work", "Hecate", "Selene", new ReplaceOptions(false, false, false));

        Assert.Equal(
            [new ReplaceMatch(1, "short Hecate", 6, 12, "Selene"), new ReplaceMatch(2, "…" + new string('x', 80) + "Hecate" + new string('y', 80) + "…", 81, 87, "Selene")],
            preview.Notes[0].Matches);
    }

    [Fact]
    public async Task Preview_window_does_not_split_a_surrogate_pair()
    {
        // 79 x and an emoji before the match: 80 characters back starts in the middle of the emoji.
        var line = "a😀" + new string('x', 79) + "Hecate";
        var preview = await Preview(For(("/Work/n.md", line)), "/Work", "Hecate", null, new ReplaceOptions(false, false, false));

        Assert.Equal(new ReplaceMatch(1, "…" + new string('x', 79) + "Hecate", 80, 86, ""), preview.Notes[0].Matches.Single());
    }

    [Fact]
    public async Task Tool_excerpt_of_a_long_line_is_as_before()
    {
        var replacer = For(("/Work/n.md", new string('x', 200) + "Hecate" + new string('y', 200) + "\n"));

        var preview = await replacer.RunAsync("/Work", "Hecate", "Selene", false, null, Ct);

        Assert.Contains($"/Work/n.md:1: …{new string('x', 30)}[-Hecate-]{{+Selene+}}{new string('y', 30)}…", preview.Output.Split('\n'));
    }

    [Fact]
    public async Task Scan_stops_at_the_time_limit()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "Hecate\n"), ("/Work/b.md", "Hecate\n"));
        store.OnRead = _ => _time.Advance(Kumbu.Core.Search.HeavyCall.TimeLimit);
        var replacer = new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev));

        var (preview, error) = await replacer.PreviewAsync("/Work", "Hecate", "Selene", new ReplaceOptions(false, false, false), Ct);

        Assert.Null(preview);
        Assert.Equal("replace: the search below /Work ran past its time limit of 10 s; narrow the path or simplify the pattern", error!.Output);
    }

    [Fact]
    public async Task Crlf_note_matches_at_line_end()
    {
        var preview = await Preview(For(("/Work/n.md", "one\r\ntwo")), "/Work", "one$", null, RegexOn);

        Assert.Equal(1, preview.Total);
    }

    [Fact]
    public async Task Catastrophic_pattern_times_out()
    {
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var error = await PreviewError(For(("/Work/n.md", new string('a', 40) + "!")), "(a+)+$", "x", RegexOn);

        Assert.Contains("time limit", error);
        Assert.Contains("(a+)+$", error);
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5), watch.Elapsed.ToString());
    }

    [Fact]
    public async Task Invalid_pattern_is_an_error() =>
        Assert.Contains("\"(\"", await PreviewError(For(("/Work/n.md", "x\n")), "(", "x", RegexOn));

    [Fact]
    public async Task Preview_without_replacement_finds_and_has_no_plan()
    {
        var preview = await Preview(_replacer, "/Work", "Hecate", null, new ReplaceOptions(Word: true, false, false));

        Assert.Null(preview.Plan);
        Assert.Equal(3, preview.Total);
        Assert.Equal(["/Work/a.md", "/Work/sub/b.md"], preview.Notes.Select(n => n.Path));
        Assert.Equal(VersionToken.Of("About Hecate.\n"), preview.Notes[1].Version);
        Assert.Equal(
            [new ReplaceMatch(1, "Hecate is the plan.", 0, 6, ""), new ReplaceMatch(2, "Hecates are many. Hecate!", 18, 24, "")],
            preview.Notes[0].Matches);
        Assert.Equal(["Hecate is the plan.\nHecates are many. Hecate!\n", "About Hecate.\n"], [await Content("/Work/a.md"), await Content("/Work/sub/b.md")]);
    }

    [Fact]
    public async Task Preview_refuses_more_than_1000_matches()
    {
        var replacer = For(("/Work/n.md", string.Concat(Enumerable.Repeat("x ", 1001))));

        Assert.Equal("replace: 1001 matches in 1 note, too many for one preview; narrow the path", await PreviewError(replacer, "x", null, new ReplaceOptions(false, false, false)));
        Assert.Equal(1000, (await Preview(For(("/Work/n.md", string.Concat(Enumerable.Repeat("x ", 1000)))), "/Work", "x", null, new ReplaceOptions(false, false, false))).Total);
    }

    [Fact]
    public async Task Apply_changes_only_the_given_notes()
    {
        var options = new ReplaceOptions(false, false, false);
        var preview = await Preview(_replacer, "/Work", "Hecate", "Selene", options);

        var (result, error, _) = await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, ["/Work/sub/b.md"], null, Ct);

        Assert.Null(error);
        Assert.Equal((1, 1), (result!.Replaced, result.Notes));
        Assert.Equal(["/Work/sub/b.md"], result.Versions.Select(v => v.Path));
        Assert.Equal("About Selene.\n", await Content("/Work/sub/b.md"));
        Assert.Equal("Hecate is the plan.\nHecates are many. Hecate!\n", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task Apply_refuses_a_note_outside_the_plan()
    {
        var options = new ReplaceOptions(false, false, false);
        var preview = await Preview(_replacer, "/Work", "Hecate", "Selene", options);

        var (result, error, _) = await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, ["/Work/sub/b.md", "/Work/c.md"], null, Ct);

        Assert.Null(result);
        Assert.Equal("replace: /Work/c.md is not in this plan; give only notes the preview listed", error!.Output);
        Assert.Equal("About Hecate.\n", await Content("/Work/sub/b.md"));
    }

    [Fact]
    public async Task Apply_ignores_an_unticked_note_that_changed()
    {
        var options = new ReplaceOptions(false, false, false);
        var preview = await Preview(_replacer, "/Work", "Hecate", "Selene", options);
        var a = (await _store.GetAsync(P("/Work/a.md"), Ct))!;
        await _store.TryReplaceAsync(a, NoteWriter.Next(a, "Hecate, changed.\n", "other", WriterRef.Server, _time.GetUtcNow().UtcDateTime), Ct);

        var (result, error, changed) = await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, ["/Work/sub/b.md"], null, Ct);

        Assert.Null(error);
        Assert.Empty(changed);
        Assert.Equal(1, result!.Notes);
        Assert.Equal("About Selene.\n", await Content("/Work/sub/b.md"));
        Assert.Equal("Hecate, changed.\n", await Content("/Work/a.md"));
    }

    [Fact]
    public async Task Apply_names_the_notes_that_changed()
    {
        var options = new ReplaceOptions(false, false, false);
        var preview = await Preview(_replacer, "/Work", "Hecate", "Selene", options);
        var b = (await _store.GetAsync(P("/Work/sub/b.md"), Ct))!;
        await _store.TryReplaceAsync(b, NoteWriter.Next(b, "About Hecate, changed.\n", "other", WriterRef.Server, _time.GetUtcNow().UtcDateTime), Ct);

        var (result, error, changed) = await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, null, null, Ct);

        Assert.Null(result);
        Assert.NotNull(error);
        Assert.Equal(["/Work/sub/b.md"], changed);
    }

    [Fact]
    public async Task A_regex_plan_belongs_to_its_options()
    {
        var plan = Plan(await _replacer.RunAsync("/Work", "Hecate", "Selene", false, null, Ct, regex: true));

        Assert.StartsWith("replace: this plan was made for a call with another", (await Run("/Work", "Hecate", "Selene", plan: plan)).Output);
        Assert.Equal("replaced 4 occurrences in 2 notes", (await _replacer.RunAsync("/Work", "Hecate", "Selene", false, plan, Ct, regex: true)).Output);
    }

    [Fact]
    public async Task Regex_excerpts_show_each_match_with_its_own_replacement()
    {
        var replacer = For(("/Work/n.md", "Hecate 2024, Hecate 2025\n"));

        var preview = await replacer.RunAsync("/Work", @"Hecate (\d+)", "$1 Hecate", false, null, Ct, regex: true);

        Assert.Contains("/Work/n.md:1: [-Hecate 2024-]{+2024 Hecate+}, Hecate 2025", preview.Output);
        Assert.Contains("/Work/n.md:1: Hecate 2024, [-Hecate 2025-]{+2025 Hecate+}", preview.Output);
        Assert.DoesNotContain("Named after", preview.Output);
    }

    [Fact]
    public async Task Link_warnings_cover_regex_matches()
    {
        var replacer = For(("/Work/Hecate.md", "h\n"), ("/Work/log.md", "See [[Hecate]].\n"));

        var preview = await Preview(replacer, "/Work/log.md", @"\[\[Hec\w+\]\]", "[[Nowhere]]", RegexOn);

        Assert.Contains("  /Work/log.md:1: [[Hecate]] → [[Nowhere]]: no such note (now /Work/Hecate.md)", preview.LinkWarnings);
        Assert.Empty(preview.NamedAfter);
    }

    [Fact]
    public async Task Literal_preview_names_the_notes_named_after_the_find()
    {
        var replacer = For(("/Work/Hecate.md", "h\n"), ("/Work/log.md", "Hecate shipped.\n"));

        var preview = await Preview(replacer, "/Work/log.md", "Hecate", "Janus", new ReplaceOptions(false, false, false));

        Assert.Equal(["/Work/Hecate.md"], preview.NamedAfter);
    }

    [Fact]
    public async Task Find_needs_only_read_access()
    {
        var reader = new Replacer(_store, _time, _plans, new FixedCaller("reader", vault => vault != "Work"));
        var options = new ReplaceOptions(false, false, false);

        var (found, findError) = await reader.PreviewAsync("/Work", "Hecate", null, options, Ct);
        var (preview, replaceError) = await reader.PreviewAsync("/Work", "Hecate", "Selene", options, Ct);

        Assert.Null(findError);
        Assert.Equal(4, found!.Total);
        Assert.Null(preview);
        Assert.Equal(Refusals.ReadOnly, replaceError!.Code);
    }

    [Fact]
    public async Task Crlf_note_keeps_its_line_endings()
    {
        Assert.Equal("one\r\nthree\r\n", await ApplyOne("one\r\ntwo\r\n", "two", "three", new ReplaceOptions(false, false, false)));
        Assert.Equal("1\r\ntwo\r\n", await ApplyOne("one\r\ntwo\r\n", "^one$", "1", RegexOn));
    }

    [Fact]
    public async Task A_note_the_replace_leaves_as_it_is_is_not_written()
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "a\n"), ("/Work/b.md", "A\n"));
        var replacer = new Replacer(store, _time, _plans, new FixedCaller(Writers.Dev));
        var options = new ReplaceOptions(false, false, IgnoreCase: true);
        var preview = await Preview(replacer, "/Work", "a", "a", options);

        var (result, error, _) = await replacer.ApplyAsync("/Work", "a", "a", options, preview.Plan!, null, null, Ct);

        Assert.Null(error);
        Assert.Equal((1, 1), (result!.Replaced, result.Notes));
        Assert.Equal(["/Work/b.md"], result.Versions.Select(v => v.Path));
        Assert.Empty((await store.GetAsync(P("/Work/a.md"), Ct))!.History);
        Assert.Equal("a\n", await store.ReadAsync(P("/Work/b.md"), Ct));
    }

    [Fact]
    public async Task Regex_numbered_group_followed_by_a_digit_is_the_group_and_the_digit() =>
        Assert.Equal("20240", await ApplyOne("2024", @"(\d+)", "$10", RegexOn));

    [Fact]
    public async Task Regex_two_digit_group_where_it_exists() =>
        Assert.Equal("l", await ApplyOne("abcdefghijkl", "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)(l)", "$12", RegexOn));

    [Fact]
    public async Task Regex_group_that_does_not_exist_stays_literal() =>
        Assert.Equal("$2", await ApplyOne("2024", @"(\d+)", "$2", RegexOn));

    [Theory]
    [InlineData("$`")]
    [InlineData("$'")]
    [InlineData("$_")]
    [InlineData("$+")]
    public async Task Regex_refuses_the_other_dotnet_only_forms(string replacement) =>
        Assert.Contains("$<name>", await PreviewError(For(("/Work/n.md", "2024\n")), @"\d+", replacement, RegexOn));

    [Fact]
    public async Task Regex_unknown_name_stays_literal() =>
        Assert.Equal("<$<z>>", await ApplyOne("2024", @"(?<y>\d+)", "<$<z>>", RegexOn));

    [Fact]
    public async Task Regex_reads_the_text_inside_an_unknown_name_like_any_other() =>
        Assert.Equal("$<x>", await ApplyOne("x", "(x)", "$<$1>", RegexOn));

    [Fact]
    public async Task Regex_refuses_dotnet_forms_inside_an_unknown_name() =>
        Assert.Contains("$<name>", await PreviewError(For(("/Work/n.md", "2024\n")), @"\d+", "$<$_>", RegexOn));

    [Fact]
    public async Task Regex_numeric_name_stays_literal() =>
        Assert.Equal("$<1>", await ApplyOne("2024", @"(\d+)", "$<1>", RegexOn));

    [Fact]
    public async Task Regex_unclosed_name_stays_literal() =>
        Assert.Equal("$<y", await ApplyOne("2024", @"(?<y>\d+)", "$<y", RegexOn));

    [Fact]
    public async Task A_note_that_takes_too_long_in_all_is_an_error()
    {
        // Each match looks ahead to the note's end: well under a millisecond each, far past 250 ms together.
        var watch = System.Diagnostics.Stopwatch.StartNew();
        var error = await PreviewError(For(("/Work/n.md", new string('a', 40_000) + "b")), "a(?=[ab]*b)", null, RegexOn);

        Assert.Contains("time limit", error);
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5), watch.Elapsed.ToString());
    }

    [Fact]
    public async Task Preview_honours_cancellation()
    {
        using var cancelled = new CancellationTokenSource();
        await cancelled.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _replacer.PreviewAsync("/Work", "Hecate", null, new ReplaceOptions(false, false, false), cancelled.Token));
    }

    [Fact]
    public async Task A_find_has_no_link_warnings_and_names_nothing()
    {
        var replacer = For(("/Work/Hecate.md", "h\n"), ("/Work/log.md", "See [[Hecate]].\n"));

        var found = await Preview(replacer, "/Work/log.md", "Hecate", null, new ReplaceOptions(false, false, false));

        Assert.Equal(1, found.Total);
        Assert.Empty(found.LinkWarnings);
        Assert.Empty(found.NamedAfter);
    }

    [Fact]
    public async Task Apply_refuses_an_empty_selection()
    {
        var options = new ReplaceOptions(false, false, false);
        var preview = await Preview(_replacer, "/Work", "Hecate", "Selene", options);

        var (result, error, _) = await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, [], null, Ct);

        Assert.Null(result);
        Assert.Equal("replace: give at least one of the plan's notes", error!.Output);
        Assert.False((await _replacer.ApplyAsync("/Work", "Hecate", "Selene", options, preview.Plan!, null, null, Ct)).Error is not null);
    }

    // --- edit replace_all ---

    [Fact]
    public async Task ReplaceAllInANoteAndInASection()
    {
        var store = new InMemoryNoteStore(("/Work/s.md", "# A\nx x\n# B\nx\n"));
        var writer = new NoteWriter(store, _time, new FixedCaller(Writers.Dev));

        var all = await writer.EditAsync("/Work/s.md#A", VersionToken.Of("# A\nx x\n# B\nx\n"), "x", "y", Ct, replaceAll: true);

        Assert.Equal("replaced 2 occurrences in section #A of /Work/s.md", all.Output);
        Assert.Equal("# A\ny y\n# B\nx\n", await store.ReadAsync(P("/Work/s.md"), Ct));
    }

    [Fact]
    public async Task ReplaceAllNeedsOldText()
    {
        var writer = new NoteWriter(_store, _time, new FixedCaller(Writers.Dev));
        var result = await writer.EditAsync("/Work/c.md", VersionToken.Of("nothing here\n"), null, "y", Ct, replaceAll: true);

        Assert.Equal(ShellResult.Error("edit: replace_all needs old_text (and no replace_section): it replaces every occurrence of old_text"), result);
    }

    [Fact]
    public async Task A_note_named_without_md_is_named_in_the_error()
    {
        var path = (await _store.ListNotesUnderAsync(P("/"), Ct))[0].Value;

        var result = await Run(path[..^".md".Length], "x", "y");

        Assert.Equal($"replace: {path[..^".md".Length]}: No such file or directory (did you mean {path}?)", result.Output);
    }
}
