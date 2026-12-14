// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Sh.Commands;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

public class LsTests
{
    private static readonly InMemoryNoteStore Reader = new(
        ("/Work/a.md", "A"), ("/Work/projects/x.md", "X"), ("/Work/projects/y.md", "Y"),
        ("/Workshop/w.md", "W"), ("/Ideas/Meeting Notes.md", "M"));

    private static Task<ShellResult> Run(params string[] args) =>
        new Ls(Reader).RunAsync(args, null, CancellationToken.None);

    [Fact]
    public void NameIsLs() => Assert.Equal("ls", new Ls(Reader).Name);

    [Theory]
    [InlineData]
    [InlineData("/")]
    public async Task ListsVaults(params string[] args) =>
        Assert.Equal(ShellResult.Ok("Ideas/\nWork/\nWorkshop/"), await Run(args));

    [Theory]
    [InlineData("/Work")]
    [InlineData("/Work/")]
    public async Task ListsDirectory(string arg)
    {
        var result = await Run(arg);
        Assert.Equal(ShellResult.Ok("a.md\nprojects/"), result);
        Assert.DoesNotContain("w.md", result.Output);
    }

    [Fact]
    public async Task NoteEchoesPath() =>
        Assert.Equal(ShellResult.Ok("/Work/projects/x.md"), await Run("/Work/projects/x.md"));

    [Fact]
    public async Task NotFound() =>
        Assert.Equal(ShellResult.Error("ls: cannot access '/Nope': No such file or directory"), await Run("/Nope"));

    [Fact]
    public async Task NormalizesDotDot() =>
        Assert.Equal(ShellResult.Ok("Meeting Notes.md"), await Run("/Work/../Ideas"));

    [Fact]
    public async Task WithoutVaultsItSaysSo() =>
        Assert.Equal(ShellResult.Ok("(no vaults)"), await new Ls(new InMemoryNoteStore()).RunAsync([], null, CancellationToken.None));

    [Fact]
    public async Task LockedVaultsAreMentioned()
    {
        var store = new InMemoryNoteStore { LockedVaults = 3 };
        Assert.Equal(
            ShellResult.Ok("(no vaults)\n(3 vaults in the database don't open with this token; the server log says how to recover them)"),
            await new Ls(store).RunAsync([], null, CancellationToken.None));
    }

    [Fact]
    public async Task RelativePath() =>
        Assert.Equal(ShellResult.Error("ls: Work/a.md: paths must be absolute (there is no working directory)"), await Run("Work/a.md"));

    [Fact]
    public async Task InvalidOption() =>
        Assert.Equal(ShellResult.Error("ls: invalid option -- 'x'"), await Run("-x", "/Work"));

    /// <summary>Bob's own vault, shared with nobody, as his session sees it.</summary>
    private static readonly VaultRights Bobs = new("\"Bob\"", "\"Bob\"", IsOwner: true, OwnerWrites: true, GroupLevel: null, Role: AccessLevel.Owner);

    private static InMemoryNoteStore Timed(bool rights = true)
    {
        var store = new InMemoryNoteStore(("/Work/a.md", "A"), ("/Work/projects/x.md", "Xä"), ("/Work/projects/y.md", "Y"), ("/Work/_archive/old.md", "O"));
        At(store, "/Work/a.md", new(2026, 11, 1, 9, 5, 0, DateTimeKind.Utc));
        At(store, "/Work/projects/x.md", new(2026, 11, 3, 10, 0, 0, DateTimeKind.Utc));
        At(store, "/Work/projects/y.md", new(2026, 11, 2, 8, 30, 0, DateTimeKind.Utc));
        At(store, "/Work/_archive/old.md", new(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc));
        if (rights) store.Rights["Work"] = Bobs;
        return store;
    }

    private static void At(InMemoryNoteStore store, string path, DateTime at)
    {
        var note = store.GetAsync(P(path), CancellationToken.None).Result!;
        store.Put(note with { LastWriteAt = at });
    }

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private static Task<ShellResult> RunOn(InMemoryNoteStore store, params string[] args) =>
        new Ls(store).RunAsync(args, null, CancellationToken.None);

    /// <summary>A blank time column.</summary>
    private static readonly string NoTime = new(' ', "2026-10-01 12:00 UTC".Length);

    [Fact]
    public async Task Long_writes_mode_owner_group_size_time_and_name_with_a_folders_total_and_newest_change()
    {
        var result = await RunOn(Timed(), "-l", "/Work");

        Assert.Equal(ShellResult.Ok(
            "-rw------- \"Bob\"  \"Bob\"  1 B  2026-11-01 09:05 UTC  a.md\n" +
            "drwx------ \"Bob\"  \"Bob\"  4 B  2026-11-03 10:00 UTC  projects/"), result);
    }

    [Fact]
    public async Task Long_counts_a_notes_size_in_utf8_bytes()
    {
        var result = await RunOn(Timed(), "-l", "/Work/projects");

        Assert.Equal(ShellResult.Ok(
            "-rw------- \"Bob\"  \"Bob\"  3 B  2026-11-03 10:00 UTC  x.md\n" +
            "-rw------- \"Bob\"  \"Bob\"  1 B  2026-11-02 08:30 UTC  y.md"), result);
    }

    [Fact]
    public async Task Long_puts_an_attachments_bytes_in_the_size_column_and_its_kind_after_its_name()
    {
        var store = Timed();
        store.AddAttachment("/Work/shot.png");

        var result = await RunOn(store, "-l", "/Work");

        Assert.Contains("-rw------- \"Bob\"  \"Bob\"  8 B  2026-10-01 12:00 UTC  shot.png  image", result.Output);
    }

    [Fact]
    public async Task Long_on_a_notes_path_lists_that_notes_line() =>
        Assert.Equal(ShellResult.Ok("-rw------- \"Bob\"  \"Bob\"  3 B  2026-11-03 10:00 UTC  /Work/projects/x.md"), await RunOn(Timed(), "-l", "/Work/projects/x.md"));

    [Fact]
    public async Task Long_on_an_attachments_path_lists_its_line()
    {
        var store = Timed();
        store.AddAttachment("/Work/shot.png");

        Assert.Equal(ShellResult.Ok("-rw------- \"Bob\"  \"Bob\"  8 B  2026-10-01 12:00 UTC  /Work/shot.png  image"), await RunOn(store, "-l", "/Work/shot.png"));
    }

    [Fact]
    public async Task Long_at_the_root_lists_each_vault_with_its_total_size_and_newest_change_archive_included() =>
        Assert.Equal(ShellResult.Ok("drwx------ \"Bob\"  \"Bob\"  6 B  2026-12-01 00:00 UTC  Work/"), await RunOn(Timed(), "-l", "/"));

    [Fact]
    public async Task Plain_ls_at_the_root_stays_as_it_is() =>
        Assert.Equal(ShellResult.Ok("Work/"), await RunOn(Timed(), "/"));

    [Fact]
    public async Task Long_marks_what_a_reader_cant_say_with_question_marks_as_posix_does()
    {
        var result = await RunOn(Timed(rights: false), "-l", "/Work");

        Assert.Equal(ShellResult.Ok(
            "-????????? ?  ?  1 B  2026-11-01 09:05 UTC  a.md\n" +
            "d????????? ?  ?  4 B  2026-11-03 10:00 UTC  projects/"), result);
    }

    [Theory]
    [InlineData("-a")]
    [InlineData("--archive")]
    public async Task The_archive_is_listed_with_a(string flag)
    {
        Assert.DoesNotContain("_archive/", (await RunOn(Timed(), "/Work")).Output);
        Assert.Contains("_archive/", (await RunOn(Timed(), flag, "/Work")).Output);
    }

    [Theory]
    [InlineData("-la")]
    [InlineData("-al")]
    [InlineData("-l", "-a")]
    [InlineData("-l", "--archive")]
    public async Task Long_and_archive_combine(params string[] flags)
    {
        var result = await RunOn(Timed(), [.. flags, "/Work"]);

        Assert.Equal(ShellResult.Ok(
            "drwx------ \"Bob\"  \"Bob\"  1 B  2026-12-01 00:00 UTC  _archive/\n" +
            "-rw------- \"Bob\"  \"Bob\"  1 B  2026-11-01 09:05 UTC  a.md\n" +
            "drwx------ \"Bob\"  \"Bob\"  4 B  2026-11-03 10:00 UTC  projects/"), result);
    }

    [Fact]
    public async Task Long_leaves_a_newer_archive_out_of_the_listing_unless_asked()
    {
        var store = Timed();

        var without = (await RunOn(store, "-l", "/Work")).Output;
        var with = (await RunOn(store, "-la", "/Work")).Output;

        Assert.DoesNotContain("_archive/", without);
        Assert.DoesNotContain("2026-12-01", without);
        Assert.Contains("1 B  2026-12-01 00:00 UTC  _archive/", with);
    }

    [Fact]
    public async Task Long_on_a_checkpoint_shows_the_checkpoints_time_and_takes_every_w_away()
    {
        var store = Timed();
        var time = new FakeTimeProvider(new DateTime(2026, 11, 20, 8, 15, 0, DateTimeKind.Utc));
        var writer = new NoteWriter(store, time, new FixedCaller(Writers.Dev));
        var shell = new Shell(store, writer, new NoteMover(store, time, new FixedCaller(Writers.Dev)), new Checkpoints(store, writer, new Plans()));
        await shell.RunAsync("mkcp /Work before", CancellationToken.None);
        time.Advance(TimeSpan.FromDays(1));

        Assert.Equal(
            "-r-------- \"Bob\"  \"Bob\"  1 B  2026-11-20 08:15 UTC  a.md\n" +
            "dr-x------ \"Bob\"  \"Bob\"  4 B  2026-11-20 08:15 UTC  projects/",
            (await shell.RunAsync("ls -l --checkpoint before /Work", CancellationToken.None)).Output);
        Assert.Equal(
            "-r-------- \"Bob\"  \"Bob\"  3 B  2026-11-20 08:15 UTC  /Work/projects/x.md",
            (await shell.RunAsync("ls -l --checkpoint before /Work/projects/x.md", CancellationToken.None)).Output);
    }

    /// <summary>Alice's Garten as Bob, a member to write, reaches it: the owner's mark on plan.md, his own on own.md.</summary>
    private static InMemoryNoteStore GartenForBob(VaultRights rights)
    {
        var store = SharedVaults.SharedGarten(asMember: true);
        Mark(store, "/Garten/plan.md", new ReadOnlySeen(Mine: false, Owner: true));
        Mark(store, "/Garten/own.md", new ReadOnlySeen(Mine: true, Owner: false));
        store.Rights["Garten"] = rights;
        store.AddVault("Work");
        store.Rights["Work"] = Bobs;
        return store;
    }

    private static void Mark(InMemoryNoteStore store, string path, ReadOnlySeen readOnly) =>
        store.Put(store.GetAsync(P(path), CancellationToken.None).Result! with { ReadOnly = readOnly });

    private static readonly VaultRights BobInGarten = new(
        "\"Alice\"", "\"Alice\"", IsOwner: false, OwnerWrites: true, GroupLevel: AccessLevel.Write, Role: AccessLevel.Write);

    [Fact]
    public async Task A_members_console_reads_her_role_her_own_marks_and_the_owners()
    {
        var store = GartenForBob(BobInGarten with { NotForAi = new ReadOnlySeen(Mine: true, Owner: false) });

        Assert.Equal(
            "drwxrwx---+ \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (shared by \"Alice\", write; not for AI by you)\n" +
            $"drwx------  \"Bob\"    \"Bob\"     0 B  {NoTime}  Work/",
            (await RunOn(store, "-l", "/")).Output);
        Assert.Equal(
            "-rw-rw----  \"Alice\"  \"Alice\"  14 B  2026-10-01 12:00 UTC  beet.md\n" +
            "-rw-r-----+ \"Alice\"  \"Alice\"  13 B  2026-10-01 12:00 UTC  own.md  (read-only by you)\n" +
            "-r--r-----+ \"Alice\"  \"Alice\"  13 B  2026-10-01 12:00 UTC  plan.md  (read-only)",
            (await RunOn(store, "-l", "/Garten")).Output);
    }

    [Fact]
    public async Task A_members_read_key_reads_its_own_rights_in_the_group_triplet_and_the_key_in_words()
    {
        var store = GartenForBob(BobInGarten with
        {
            GroupLevel = AccessLevel.Read, Key = AccessLevel.Read, NotForAi = new ReadOnlySeen(Mine: false, Owner: true), Person = false,
        });

        Assert.StartsWith(
            "drwxr-x---+ \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (shared by \"Alice\", write; key: read; not for AI)\n",
            (await RunOn(store, "-l", "/")).Output);
        Assert.Equal(
            "-rw-r-----  \"Alice\"  \"Alice\"  14 B  2026-10-01 12:00 UTC  beet.md\n" +
            "-rw-r-----+ \"Alice\"  \"Alice\"  13 B  2026-10-01 12:00 UTC  own.md  (read-only by the user)\n" +
            "-r--r-----+ \"Alice\"  \"Alice\"  13 B  2026-10-01 12:00 UTC  plan.md  (read-only)",
            (await RunOn(store, "-l", "/Garten")).Output);
    }

    [Fact]
    public async Task The_long_listing_of_the_vaults_says_which_one_is_adult()
    {
        var store = GartenForBob(BobInGarten with { Adult = true });

        Assert.StartsWith(
            "drwxrwx--- \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (shared by \"Alice\", write; adult)\n",
            (await RunOn(store, "-l", "/")).Output);
    }

    [Fact]
    public async Task The_owners_read_key_reads_its_own_rights_in_the_owner_triplet_and_the_members_highest_level_in_the_group()
    {
        var store = SharedVaults.SharedGarten(asMember: false);
        Mark(store, "/Garten/plan.md", new ReadOnlySeen(Mine: true, Owner: false));
        store.Rights["Garten"] = new("\"Alice\"", "\"Alice\"", IsOwner: true, OwnerWrites: false, GroupLevel: AccessLevel.Write, Role: AccessLevel.Owner,
            Key: AccessLevel.Read, NotForAi: new ReadOnlySeen(Mine: true, Owner: false), Person: false);

        Assert.Equal(
            "dr-xrwx---+ \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (key: read; not for AI by the user)",
            (await RunOn(store, "-l", "/")).Output);
        Assert.Equal(
            "-r--r-----+ \"Alice\"  \"Alice\"  13 B  2026-10-01 12:00 UTC  /Garten/plan.md  (read-only by the user)",
            (await RunOn(store, "-l", "/Garten/plan.md")).Output);
    }

    [Fact]
    public async Task The_owners_read_only_mark_takes_w_from_her_and_her_members_and_says_by_you()
    {
        var store = SharedVaults.SharedGarten(asMember: false);
        store.Rights["Garten"] = new("\"Alice\"", "\"Alice\"", IsOwner: true, OwnerWrites: false, GroupLevel: AccessLevel.Read, Role: AccessLevel.Owner,
            ReadOnly: new ReadOnlySeen(Mine: true, Owner: false));

        Assert.Equal(
            "dr-xr-x---+ \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (read-only by you)",
            (await RunOn(store, "-l", "/")).Output);
        // The vault's mark is on the vault's line: its files lose w, with no + and no words of their own.
        Assert.Equal(
            "-r--r----- \"Alice\"  \"Alice\"  14 B  2026-10-01 12:00 UTC  /Garten/beet.md",
            (await RunOn(store, "-l", "/Garten/beet.md")).Output);
    }

    [Fact]
    public async Task A_vault_whose_owner_is_deactivated_says_so()
    {
        var store = GartenForBob(BobInGarten with { OwnerWrites = false, GroupLevel = AccessLevel.Read, Inactive = Refusals.OwnerInactive });

        Assert.StartsWith(
            "dr-xr-x--- \"Alice\"  \"Alice\"  40 B  2026-10-01 12:00 UTC  Garten/  (shared by \"Alice\", write; owner deactivated)\n",
            (await RunOn(store, "-l", "/")).Output);
    }

    [Fact]
    public async Task Long_at_the_root_keeps_the_damaged_and_locked_lines()
    {
        var store = Timed();
        store.LockedVaults = 1;

        Assert.EndsWith("\n(1 vault in the database doesn't open with this token; the server log says how to recover it)", (await RunOn(store, "-l", "/")).Output);
    }

    [Fact]
    public async Task TooManyArguments() =>
        Assert.Equal(ShellResult.Error("ls: too many arguments"), await Run("/Work", "/Ideas"));

    [Fact]
    public async Task A_shared_vault_shows_its_owner_and_the_callers_level()
    {
        var store = SharedVaults.SharedGarten(asMember: true);
        store.Infos["Garten"] = new VaultInfo("\"Alice\"", AccessLevel.Read, true);
        store.AddVault("Work");

        var result = await TestShell.Of(store).RunAsync("ls", CancellationToken.None);

        Assert.Equal("Garten/ (shared by \"Alice\", read)\nWork/", result.Output);
    }

    [Fact]
    public async Task A_vault_marked_not_for_AI_says_so()
    {
        var store = SharedVaults.SharedGarten(asMember: true);
        store.Infos["Garten"] = new VaultInfo("\"Alice\"", AccessLevel.Read, true, NotForAi: true);
        store.AddVault("Work");
        store.Infos["Work"] = new VaultInfo(null, AccessLevel.Owner, false, NotForAi: true);

        var result = await TestShell.Of(store).RunAsync("ls", CancellationToken.None);

        Assert.Equal("Garten/ (shared by \"Alice\", read; not for AI)\nWork/ (not for AI)", result.Output);
    }

    [Fact]
    public async Task A_vault_its_owner_marked_adult_says_so()
    {
        var store = SharedVaults.SharedGarten(asMember: true);
        store.Infos["Garten"] = new VaultInfo("\"Alice\"", AccessLevel.Read, true, Adult: true);
        store.AddVault("Work");
        store.Infos["Work"] = new VaultInfo(null, AccessLevel.Owner, false, NotForAi: true, Adult: true);

        var result = await TestShell.Of(store).RunAsync("ls", CancellationToken.None);

        Assert.Equal("Garten/ (shared by \"Alice\", read; adult)\nWork/ (not for AI; adult)", result.Output);
    }
}
