// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Publishing;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>publish</c> (publish spec §3.9): the link once, after <c>add</c>, never in <c>ls</c>; a refusal keeps its code.</summary>
public class PublishCommandTests
{
    private const string Link = "https://kumbu.example.org/s#K7QM-4XDA-0000-1111-2222-3333-4444-5555";

    private static readonly DateTime At = new(2026, 11, 5, 14, 32, 7, DateTimeKind.Utc);

    private sealed class FakePublisher : IPublisher
    {
        public List<string> Calls { get; } = [];

        public IReadOnlyList<PublicationLine> Lines { get; init; } = [];

        public IReadOnlyList<string> Plain { get; init; } = [];

        public bool PdfsLeftOut { get; init; }

        public Exception? Throws { get; init; }

        public Task<IReadOnlyList<PublicationLine>> ListAsync(VaultPath under, CancellationToken ct)
        {
            Calls.Add($"ls {under}");
            return Throws is null ? Task.FromResult(Lines) : Task.FromException<IReadOnlyList<PublicationLine>>(Throws);
        }

        public PublishOutcome? Outcome { get; init; }

        public PublishWalk? Options { get; private set; }

        public Task<PublishOutcome> AddAsync(VaultPath note, PublishWalk options, CancellationToken ct)
        {
            Calls.Add($"add {note}");
            Options = options;
            return Throws is null ? Task.FromResult(Outcome ?? new PublishOutcome(Link, At, Plain, PdfsLeftOut)) : Task.FromException<PublishOutcome>(Throws);
        }

        public Task<PublishOutcome> UpdateAsync(VaultPath note, PublishWalk options, CancellationToken ct)
        {
            Calls.Add($"update {note}");
            Options = options;
            return Throws is null ? Task.FromResult(Outcome ?? new PublishOutcome(null, At.AddHours(1).AddMinutes(38), Plain, PdfsLeftOut)) : Task.FromException<PublishOutcome>(Throws);
        }

        public Task WithdrawAsync(VaultPath note, CancellationToken ct)
        {
            Calls.Add($"rm {note}");
            return Throws is null ? Task.CompletedTask : Task.FromException(Throws);
        }

        public Task SetAutoAsync(VaultPath note, bool auto, CancellationToken ct)
        {
            Calls.Add($"auto {note} {(auto ? "on" : "off")}");
            return Throws is null ? Task.CompletedTask : Task.FromException(Throws);
        }

        public Task SetExpiryAsync(VaultPath note, DateTime? expiresAt, CancellationToken ct)
        {
            Calls.Add($"expires {note} {(expiresAt is { } at ? at.ToString("O") : "never")}");
            return Throws is null ? Task.CompletedTask : Task.FromException(Throws);
        }
    }

    private static Task<ShellResult> Run(IPublisher? publisher, string line)
    {
        var store = new InMemoryNoteStore();
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded);
        var caller = new FixedCaller(Writers.Dev);
        var shell = new Shell(store, new NoteWriter(store, time, caller), new NoteMover(store, time, caller), publisher: publisher);
        return shell.RunAsync(line, CancellationToken.None);
    }

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    [Fact]
    public async Task Add_prints_the_link_once_and_what_became_text()
    {
        var publisher = new FakePublisher { Plain = ["report.pdf", "missing.png"], PdfsLeftOut = true };

        var result = await Run(publisher, "publish add /Work/Routing/Questions.md");

        Assert.Equal(
            ShellResult.Ok($"""
                published /Work/Routing/Questions.md as a copy of 2026-11-05 14:32 UTC
                link (shown once): {Link}
                not copied, plain text instead: report.pdf, missing.png; PDFs are not published yet
                """),
            result);
        Assert.Equal(["add /Work/Routing/Questions.md"], publisher.Calls);

        var clean = await Run(new FakePublisher(), "publish add /Work/Routing/Questions.md");
        Assert.Equal(ShellResult.Ok($"published /Work/Routing/Questions.md as a copy of 2026-11-05 14:32 UTC\nlink (shown once): {Link}"), clean);

        var image = await Run(new FakePublisher { Plain = ["flow.png"] }, "publish add /Work/Routing/Questions.md");
        Assert.EndsWith("\nnot copied, plain text instead: flow.png", image.Output, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Update_and_rm_say_what_happened_without_the_link()
    {
        var publisher = new FakePublisher();

        var updated = await Run(publisher, "publish update /Work/Routing/Questions.md");
        var withdrawn = await Run(publisher, "publish rm /Work/Routing/Questions.md");

        Assert.Equal(ShellResult.Ok("updated the published copy of /Work/Routing/Questions.md (2026-11-05 16:10 UTC); the link stays the same"), updated);
        Assert.Equal(ShellResult.Ok("withdrew the publication of /Work/Routing/Questions.md; its link reads nothing now"), withdrawn);
        Assert.Equal(["update /Work/Routing/Questions.md", "rm /Work/Routing/Questions.md"], publisher.Calls);
    }

    [Fact]
    public async Task Ls_never_prints_a_link()
    {
        var publisher = new FakePublisher
        {
            Lines =
            [
                new PublicationLine(P("/Work/Routing/Questions.md"), At, false),
                new PublicationLine(P("/Work/Ideas.md"), At.AddDays(-1), true),
            ],
        };

        var result = await Run(publisher, "publish ls /Work");

        Assert.Equal(
            ShellResult.Ok("""
                /Work/Ideas.md  2026-11-04 14:32 UTC  older: yes
                /Work/Routing/Questions.md  2026-11-05 14:32 UTC  older: no
                """),
            result);
        Assert.DoesNotContain("/s#", result.Output, StringComparison.Ordinal);
        Assert.DoesNotContain("link", result.Output, StringComparison.Ordinal);
        Assert.Equal(["ls /Work"], publisher.Calls);
    }

    [Fact]
    public async Task Ls_defaults_to_every_vault_and_says_when_there_are_none()
    {
        var publisher = new FakePublisher();

        Assert.Equal(ShellResult.Ok("no published notes below /"), await Run(publisher, "publish ls"));
        Assert.Equal(ShellResult.Ok("no published notes below /Work"), await Run(publisher, "publish ls /Work"));
        Assert.Equal(["ls /", "ls /Work"], publisher.Calls);
    }

    [Fact]
    public async Task A_members_ls_is_paths_alone()
    {
        var publisher = new FakePublisher
        {
            Lines = [new PublicationLine(P("/alices-work/b.md"), null, null), new PublicationLine(P("/alices-work/a.md"), null, null)],
        };

        Assert.Equal(ShellResult.Ok("/alices-work/a.md\n/alices-work/b.md"), await Run(publisher, "publish ls /alices-work"));
    }

    [Fact]
    public async Task A_refusal_keeps_its_code()
    {
        const string sentence = "this key may not publish in Work; its owner can allow it (\"May publish\") under API keys or Connections in the web app";
        var publisher = new FakePublisher { Throws = new PublishRefusedException(sentence, ShellErrorKind.Refused, Refusals.NoPublishRight) };

        var result = await Run(publisher, "publish add /Work/a.md");

        Assert.True(result.IsError);
        Assert.Equal($"publish add: {sentence}", result.Output);
        Assert.Equal(Refusals.NoPublishRight, result.Code);
        Assert.Equal(ShellErrorKind.Refused, result.Kind);
    }

    [Fact]
    public async Task Other_failures_keep_their_kind()
    {
        var publisher = new FakePublisher { Throws = new PublishRefusedException("/Work/a.md is not published", ShellErrorKind.NotFound) };

        var result = await Run(publisher, "publish rm /Work/a.md");

        Assert.Equal(ShellResult.Error("publish rm: /Work/a.md is not published") with { Kind = ShellErrorKind.NotFound }, result);
    }

    [Theory]
    [InlineData("publish")]
    [InlineData("publish show /Work/a.md")]
    [InlineData("publish LS")]
    public async Task Without_a_subcommand_it_says_how(string line)
    {
        var publisher = new FakePublisher();

        var result = await Run(publisher, line);

        Assert.Equal(ShellResult.Error("publish: give ls, add, update, auto, expires or rm (help publish)") with { Kind = ShellErrorKind.Invalid }, result);
        Assert.Empty(publisher.Calls);
    }

    [Theory]
    [InlineData("publish add", "publish add: missing operand (publish add <note>)")]
    [InlineData("publish rm /Work/a.md /Work/b.md", "publish rm: too many arguments")]
    [InlineData("publish ls /Work /Ideas", "publish ls: too many arguments")]
    [InlineData("publish update Work/a.md", "publish update: Work/a.md: paths must be absolute (there is no working directory)")]
    public async Task Operands_are_checked_before_anything_runs(string line, string error)
    {
        var publisher = new FakePublisher();

        var result = await Run(publisher, line);

        Assert.True(result.IsError);
        Assert.StartsWith(error, result.Output, StringComparison.Ordinal);
        Assert.Empty(publisher.Calls);
    }

    [Theory]
    [InlineData("publish ls /Work")]
    [InlineData("publish add /Work/a.md")]
    public async Task Without_a_publisher_it_says_so(string line) =>
        Assert.Equal(ShellResult.Error("publish: publishing isn't available here"), await Run(null, line));

    [Fact]
    public async Task Help_names_every_subcommand()
    {
        var help = (await Run(null, "help publish")).Output;

        Assert.Equal(
            """
            publish ls [path]        the published notes below a path; a link is never shown again
            publish add <note> [--depth N] [--without <note>]... [--dry-run] [--auto] [--expires T]
                                     publish a copy of the note behind a secret link, shown once
            publish update <note> [--depth N] [--without <note>]...
                                     replace the copy with the notes as they are now; the link stays
              --depth N              also take the notes it links to, N links deep (0 to 5; for add, default 0)
              --without <note>       leave a note out, and what is reached only through it (repeatable)
              --dry-run              add only: list what would be published, publish nothing
              --auto                 add only: the copy follows its notes, as publish auto on
              --expires T            add only: the link stops working after T (12h, 30d, 2w) or at a
                                     UTC time (2027-01-31, 2027-01-31 18:00); as publish expires
              update keeps the stored depth and --without list unless given.
            publish auto <note> on|off
                                     on: the server updates the copy 2 minutes after its notes were last
                                     written (at the latest 30 minutes after a write), with whatever anyone
                                     with write access wrote; never with notes the copy doesn't hold yet
                                     (a changed list waits for publish update). off: the copy stays as it is
            publish expires <note> T|never
                                     the link stops working after T or at a UTC time, as --expires;
                                     never: it works until withdrawn. An expired link reads nothing, as a
                                     withdrawn one, but the copy stays: a later expiry opens it again
            publish rm <note>        withdraw the publication; its link reads nothing from then on
            Only the vault's owner publishes, with a key or connection she allowed to ("May publish").
            add and update print every note the copy takes and every note left behind. Before you
            publish more than the one note, show that list to the person and let them confirm it.
            Links between the notes of a copy stay links; links to other notes become plain text.
            Frontmatter, tags, comments and images' metadata stay behind. PDFs are not published yet.
            A reader password for a link is set in the web app (Publish dialog), never here; ls shows it.
            Notes and folders the owner marked unpublishable are never published, nor walked through.
            """,
            help.TrimEnd());
        var lines = help.Split('\n');
        int Line(string start) => Array.FindIndex(lines, l => l.StartsWith(start, StringComparison.Ordinal));
        Assert.True(Line("publish add ") < Line("  --depth N") && Line("publish update ") < Line("  --depth N"));
        Assert.True(Line("  update keeps the stored depth") < Line("publish rm <note>"));
        Assert.Equal("publish ls [path] | add|update <note> [--depth N] [--without <note>]... | auto <note> on|off | expires <note> T|never | rm <note>", new Kumbu.Core.Sh.Commands.PublishCommand(null).Usage);
        Assert.Contains("\n  publish ls|add|update|rm <note> share a note, with --depth N the notes it links to, as a read-only copy behind a secret link; show the person the list it prints before publishing more than one note\n", Manual.ToolDescription);
    }

    [Fact]
    public async Task Add_with_depth_lists_the_notes_and_those_left_out()
    {
        var publisher = new FakePublisher
        {
            Outcome = new PublishOutcome(Link, At, [], false, [P("/Work/Plan.md"), P("/Work/Budget.md")], [new LeftOutNote(P("/Work/Salaries.md"), "unpublishable")]),
        };

        var result = await Run(publisher, "publish add /Work/Plan.md --depth 1 --without /Work/Old.md");

        Assert.Equal(1, publisher.Options!.Depth);
        Assert.Equal([P("/Work/Old.md")], publisher.Options.Without);
        Assert.Equal(
            $"published /Work/Plan.md with 2 notes as a copy of 2026-11-05 14:32 UTC\nlink (shown once): {Link}\nnotes:\n  /Work/Plan.md\n  /Work/Budget.md\nleft out:\n  /Work/Salaries.md  marked unpublishable",
            result.Output);
    }

    [Fact]
    public async Task Add_dry_run_says_nothing_was_published()
    {
        var publisher = new FakePublisher { Outcome = new PublishOutcome(null, default, [], false, [P("/Work/Plan.md"), P("/Work/B.md")], [], DryRun: true) };

        var result = await Run(publisher, "publish add /Work/Plan.md --depth 1 --dry-run");

        Assert.True(publisher.Options!.DryRun);
        Assert.StartsWith("would publish /Work/Plan.md with 2 notes; nothing was published\nnotes:", result.Output);
    }

    [Fact]
    public async Task Update_lists_added_and_removed()
    {
        var publisher = new FakePublisher { Outcome = new PublishOutcome(null, At, [], false, [P("/Work/Plan.md"), P("/Work/D.md")], [], [P("/Work/D.md")], [P("/Work/B.md")]) };

        var result = await Run(publisher, "publish update /Work/Plan.md");

        Assert.Null(publisher.Options!.Depth);
        Assert.EndsWith("added:\n  /Work/D.md\nremoved:\n  /Work/B.md", result.Output);
    }

    [Theory]
    [InlineData("publish add /Work/Plan.md --depth 6")]
    [InlineData("publish add /Work/Plan.md --depth")]
    [InlineData("publish update /Work/Plan.md --dry-run")]
    [InlineData("publish ls --depth 1")]
    [InlineData("publish add /Work/Plan.md --deep 1")]
    [InlineData("publish update /Work/Plan.md --auto")]
    [InlineData("publish auto /Work/Plan.md")]
    [InlineData("publish auto /Work/Plan.md yes")]
    [InlineData("publish auto /Work/Plan.md on --depth 1")]
    public async Task Wrong_options_are_invalid(string line)
    {
        var publisher = new FakePublisher();

        var result = await Run(publisher, line);

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
        Assert.Empty(publisher.Calls);
    }

    [Fact]
    public async Task Ls_names_how_many_notes_a_bundle_holds()
    {
        var publisher = new FakePublisher { Lines = [new PublicationLine(P("/Work/Plan.md"), At, false, 3), new PublicationLine(P("/Work/A.md"), At, false, 1)] };

        var result = await Run(publisher, "publish ls /Work");

        Assert.Equal("/Work/A.md  2026-11-05 14:32 UTC  older: no\n/Work/Plan.md  2026-11-05 14:32 UTC  older: no  notes: 3", result.Output);
    }

    [Fact]
    public async Task Auto_turns_following_on_and_off()
    {
        var publisher = new FakePublisher();

        var on = await Run(publisher, "publish auto /Work/Plan.md on");
        var off = await Run(publisher, "publish auto /Work/Plan.md off");

        Assert.Equal(["auto /Work/Plan.md on", "auto /Work/Plan.md off"], publisher.Calls);
        Assert.Equal("/Work/Plan.md: the copy follows its notes: the server updates it 2 minutes after they were last written", on.Output);
        Assert.Equal("/Work/Plan.md: the copy no longer follows its notes; publish update makes a new one", off.Output);
    }

    [Fact]
    public async Task Add_with_auto_says_the_copy_follows()
    {
        var publisher = new FakePublisher { Outcome = new PublishOutcome(Link, At, [], false, Auto: true) };

        var result = await Run(publisher, "publish add /Work/Plan.md --auto");

        Assert.True(publisher.Options!.Auto);
        Assert.Contains("the copy follows its notes", result.Output);
    }

    [Fact]
    public async Task Ls_says_which_copies_follow()
    {
        var publisher = new FakePublisher { Lines = [new PublicationLine(P("/Work/Plan.md"), At, false, 1, true)] };

        var result = await Run(publisher, "publish ls /Work");

        Assert.Equal("/Work/Plan.md  2026-11-05 14:32 UTC  older: no  auto: on", result.Output);
    }

    [Fact]
    public async Task Expires_takes_a_span_a_time_or_never()
    {
        var now = InMemoryNoteStore.Seeded;
        var publisher = new FakePublisher();

        var month = await Run(publisher, "publish expires /Work/Q.md 30d");
        var date = await Run(publisher, "publish expires /Work/Q.md 2027-01-31");
        var never = await Run(publisher, "publish expires /Work/Q.md never");

        Assert.Equal($"/Work/Q.md: the link stops working on {now.AddDays(30):yyyy-MM-dd HH:mm} UTC", month.Output);
        Assert.Equal("/Work/Q.md: the link stops working on 2027-01-31 00:00 UTC", date.Output);
        Assert.Equal("/Work/Q.md: the link works until the publication is withdrawn", never.Output);
        Assert.Equal([$"expires /Work/Q.md {now.AddDays(30):O}", "expires /Work/Q.md 2027-01-31T00:00:00.0000000Z", "expires /Work/Q.md never"], publisher.Calls);
    }

    [Theory]
    [InlineData("publish expires /Work/Q.md soon")]
    [InlineData("publish expires /Work/Q.md")]
    [InlineData("publish add /Work/Q.md --expires")]
    [InlineData("publish add /Work/Q.md --expires 3y")]
    [InlineData("publish update /Work/Q.md --expires 3d")]
    public async Task A_bad_expiry_is_refused_before_the_publisher(string line)
    {
        var publisher = new FakePublisher();
        var result = await Run(publisher, line);
        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
        Assert.Empty(publisher.Calls);
    }

    [Fact]
    public async Task Add_passes_the_expiry_and_ls_shows_it_and_the_password()
    {
        var now = InMemoryNoteStore.Seeded;
        var publisher = new FakePublisher
        {
            Outcome = new PublishOutcome(Link, At, [], false, ExpiresAt: now.AddHours(12)),
            Lines =
            [
                new PublicationLine(P("/Work/A.md"), At, false, ExpiresAt: now.AddDays(2), Locked: true),
                new PublicationLine(P("/Work/B.md"), At, false, ExpiresAt: now.AddDays(-1)),
            ],
        };

        var added = await Run(publisher, "publish add /Work/A.md --expires 12h");
        var listed = await Run(publisher, "publish ls /Work");

        Assert.Equal(now.AddHours(12), publisher.Options!.ExpiresAt);
        Assert.Contains($"\nthe link stops working on {now.AddHours(12):yyyy-MM-dd HH:mm} UTC\n", added.Output, StringComparison.Ordinal);
        Assert.Equal(
            $"/Work/A.md  2026-11-05 14:32 UTC  older: no  expires: {now.AddDays(2):yyyy-MM-dd HH:mm} UTC  password: on\n"
            + $"/Work/B.md  2026-11-05 14:32 UTC  older: no  expired: {now.AddDays(-1):yyyy-MM-dd HH:mm} UTC",
            listed.Output);
    }
}
