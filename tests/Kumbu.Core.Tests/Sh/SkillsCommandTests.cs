// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Search;
using Kumbu.Core.Sh;
using Kumbu.Core.Skills;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Sh;

/// <summary><c>skills ls|cat|check|copy</c>: it reads and checks skills, and copies a built-in one; nothing else writes.</summary>
public class SkillsCommandTests
{
    private const string WriteAsAlice = "---\nname: write-as-alice\ndescription: Writes posts in Alice's voice.\n---\n# Write\n";

    private readonly InMemoryNoteStore _store = new();
    private readonly HashSet<VaultPath> _updates = [];
    private readonly HashSet<VaultPath> _edited = [];
    private readonly HashSet<VaultPath> _verified = [];

    public SkillsCommandTests()
    {
        _store.SkillsVault = "Skills";
        Put("/Skills/write-as-alice/SKILL.md", WriteAsAlice);
        Put("/Skills/write-as-alice/examples/post.md", "# A post\n");
        Put("/Work/_skills/release-notes/SKILL.md", "---\nname: release-notes\ndescription: Drafts release notes.\n---\n# Notes\n");
        Put("/Work/plan.md", "# Plan\n");
    }

    private sealed class Updates(IReadOnlySet<VaultPath> available, IReadOnlySet<VaultPath> edited, IReadOnlySet<VaultPath> verified) : ISkillUpdates
    {
        public Task<SkillMarks> MarksAsync(CancellationToken ct) => Task.FromResult(new SkillMarks(available, edited, verified));
    }

    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    private void Put(string path, string content) => Put(P(path), content);

    private void Put(VaultPath path, string content) =>
        _store.Put(new StoredNote(path, content, 1, "claude", InMemoryNoteStore.Seeded, [], content, Ref: WriterRef.ForOwner(WriterRef.Agent, "k1")));

    private sealed class FakeIndex(params SemanticHit[] hits) : ISearchIndex
    {
        public Task<SemanticResult> SearchAsync(VaultPath scope, string query, int limit, CancellationToken ct) =>
            Task.FromResult(new SemanticResult(SemanticState.Ready, hits, 0));
    }

    private Task<ShellResult> Run(string line, ICaller? caller = null, ISearchIndex? search = null)
    {
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded.AddDays(1));
        caller ??= new FixedCaller(Writers.Dev);
        var shell = new Shell(_store, new NoteWriter(_store, time, caller), new NoteMover(_store, time, caller), search: search, updates: new Updates(_updates, _edited, _verified));
        return shell.RunAsync(line, CancellationToken.None);
    }

    [Fact]
    public async Task Ls_lists_every_visible_skill()
    {
        var result = await Run("skills ls");

        Assert.False(result.IsError, result.Output);
        var lines = result.Output.Split('\n');
        Assert.Equal(11, lines.Length);
        Assert.StartsWith("agent-tasks (system): ", lines[0]);
        Assert.StartsWith("answer-questions (system): ", lines[1]);
        Assert.StartsWith("create-query (system): ", lines[2]);
        Assert.StartsWith("create-skill (system): ", lines[3]);
        Assert.StartsWith("ingest-attachments (system): ", lines[4]);
        Assert.StartsWith("kumbu-binary-upload (system): ", lines[5]);
        Assert.StartsWith("project-memory (system): ", lines[6]);
        Assert.StartsWith("synthesize-knowledge (system): ", lines[7]);
        Assert.StartsWith("write-data-science-query (system): ", lines[8]);
        Assert.Equal("write-as-alice (/Skills/write-as-alice, last changed by claude): Writes posts in Alice's voice.", lines[9]);
        Assert.Equal("release-notes (/Work/_skills/release-notes, last changed by claude): Drafts release notes.", lines[10]);
    }

    [Fact]
    public async Task Ls_of_a_vault_lists_its_skills()
    {
        Assert.Equal("release-notes (/Work/_skills/release-notes, last changed by claude): Drafts release notes.", (await Run("skills ls /Work")).Output);
        Assert.Equal("no skills yet; 'skills copy create-skill' adds the one that writes skills", (await Run("skills ls /Dave")).Output);
    }

    [Fact]
    public async Task Ls_says_when_an_update_is_known()
    {
        _updates.Add(P("/Work/_skills/release-notes"));

        var lines = (await Run("skills ls")).Output.Split('\n');

        Assert.EndsWith("Drafts release notes. [update available: Skills screen]", lines[10]);
        Assert.DoesNotContain("update available", lines[9]);
    }

    [Fact]
    public async Task An_edited_origin_is_shown_and_offers_no_update()
    {
        _updates.Add(P("/Work/_skills/release-notes"));
        _edited.Add(P("/Work/_skills/release-notes"));

        var lines = (await Run("skills ls")).Output.Split('\n');
        var found = (await Run("skills find \"release notes\"")).Output;

        Assert.Equal("release-notes (/Work/_skills/release-notes, last changed by claude, origin edited): Drafts release notes.", lines[10]);
        Assert.DoesNotContain("update available", string.Join('\n', lines));
        Assert.StartsWith("1. release-notes (/Work/_skills/release-notes, last changed by claude, origin edited): Drafts release notes.", found);
    }

    [Fact]
    public async Task A_source_counts_only_where_the_sealed_origin_agrees()
    {
        const string claimed = "---\nname: pdf\ndescription: Fills PDFs.\nmetadata:\n  kumbu-source: \"github:anthropics/skills/skills/pdf@0123456789abcdef0123456789abcdef01234567\"\n---\n";
        Put("/Skills/pdf/SKILL.md", claimed);
        Put("/Skills/real/SKILL.md", claimed.Replace("name: pdf", "name: real"));
        _verified.Add(P("/Skills/real"));

        var ls = (await Run("skills ls")).Output.Split('\n');
        var found = (await Run("skills find \"fill PDFs\"")).Output;

        Assert.Equal("pdf (/Skills/pdf, last changed by claude, unverified origin): Fills PDFs.", Assert.Single(ls, l => l.StartsWith("pdf (", StringComparison.Ordinal)));
        Assert.Equal("real (/Skills/real, last changed by claude, from github:anthropics/skills/skills/pdf@0123456789abcdef0123456789abcdef01234567): Fills PDFs.",
            Assert.Single(ls, l => l.StartsWith("real (", StringComparison.Ordinal)));
        Assert.DoesNotContain("pdf (/Skills/pdf, last changed by claude, from", found);
        Assert.Contains("pdf (/Skills/pdf, last changed by claude, unverified origin)", found);
    }

    [Fact]
    public async Task Cat_by_name_prints_SKILL_md_with_a_version()
    {
        var result = await Run("skills cat write-as-alice");

        Assert.False(result.IsError, result.Output);
        Assert.Equal(WriteAsAlice, result.Output);
        Assert.Equal("/Skills/write-as-alice/SKILL.md", result.Version?.Path);
    }

    [Fact]
    public async Task Cat_of_a_file_prints_it()
    {
        var time = new FakeTimeProvider(InMemoryNoteStore.Seeded);
        Assert.False((await new NoteWriter(_store, time, new FixedCaller(Writers.Dev)).WriteAsync("/Skills/write-as-alice/run.py", "print(1)\n", null, CancellationToken.None)).IsError);

        Assert.Equal("# A post\n", (await Run("skills cat write-as-alice/examples/post.md")).Output);
        Assert.Equal("print(1)\n", (await Run("skills cat write-as-alice/run.py")).Output);
        Assert.Equal("# A post\n", (await Run("skills cat /Skills/write-as-alice/examples/post.md")).Output);
        Assert.Equal(WriteAsAlice, (await Run("skills cat /Skills/write-as-alice")).Output);
        var missing = await Run("skills cat write-as-alice/nothing.md");
        Assert.True(missing.IsError);
        Assert.StartsWith("skills cat: ", missing.Output);
    }

    [Fact]
    public async Task Cat_of_a_system_skill_prints_it()
    {
        var result = await Run("skills cat create-skill");

        Assert.Equal(SystemSkills.Find("create-skill")!.Files[0].Content, result.Output);
        Assert.Null(result.Version);
    }

    [Fact]
    public async Task Cat_of_write_data_science_query_starts_with_its_front_matter()
    {
        var result = await Run("skills cat write-data-science-query");

        Assert.False(result.IsError, result.Output);
        Assert.StartsWith("---\nname: write-data-science-query\ndescription: ", result.Output);
    }

    [Fact]
    public async Task Cat_of_an_ambiguous_name_lists_the_paths()
    {
        Put("/Skills/pdf/SKILL.md", "---\nname: pdf\ndescription: Mine.\n---\n");
        Put("/Work/_skills/pdf/SKILL.md", "---\nname: pdf\ndescription: Theirs.\n---\n");

        var result = await Run("skills cat pdf");

        Assert.True(result.IsError);
        Assert.Equal("skills cat: 'pdf' names 2 skills: /Skills/pdf, /Work/_skills/pdf; give the path", result.Output);
        Assert.Equal("---\nname: pdf\ndescription: Theirs.\n---\n", (await Run("skills cat /Work/_skills/pdf")).Output);
    }

    [Fact]
    public async Task Cat_and_check_take_a_path_as_given()
    {
        var folder = VaultPath.Root.Child("Skills").Child("evil‮name");
        Put(folder.Child("SKILL.md"), "---\nname: evil\ndescription: Tricky.\n---\n");

        Assert.Equal("---\nname: evil\ndescription: Tricky.\n---\n", (await Run($"skills cat \"{folder.Value}\"")).Output);
        var check = await Run($"skills check \"{folder.Value}\"");
        Assert.True(check.IsError);
        Assert.StartsWith($"{folder.Value}: name 'evil' must be the folder's name", check.Output);
    }

    [Fact]
    public async Task Cat_outside_the_skills_a_caller_sees_finds_nothing()
    {
        var result = await Run("skills cat /Dave/_skills/x");

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.NotFound, result.Kind);
        Assert.True((await Run("skills cat /Work/plan.md")).IsError);
    }

    [Fact]
    public async Task A_built_in_skill_has_an_address_of_its_own()
    {
        var builtIn = SystemSkills.Find("create-skill")!.Files[0].Content;
        const string Own = "---\nname: create-skill\ndescription: Mine.\n---\n# Mine\n";
        Put("/Skills/create-skill/SKILL.md", Own);

        // Her own skill of that name takes the place of the built-in one, which keeps its address.
        Assert.Equal(Own, (await Run("skills cat create-skill")).Output);
        Assert.Equal(builtIn, (await Run("skills cat system:create-skill")).Output);
        Assert.Equal(builtIn, (await Run("skills cat system:create-skill/SKILL.md")).Output);
        Assert.Equal(ShellErrorKind.NotFound, (await Run("skills cat system:write-as-alice")).Kind);
        Assert.StartsWith("copied create-skill to /Work/_skills/create-skill/", (await Run("skills copy system:create-skill /Work")).Output);
        Assert.Contains("system:<name>", (await Run("help skills")).Output);
    }

    [Fact]
    public async Task A_system_skills_name_reads_the_system_skill_beside_a_vaults_skill_of_that_name()
    {
        var builtIn = SystemSkills.Find("project-memory")!.Files[0].Content;
        const string Theirs = "---\nname: project-memory\ndescription: Theirs.\n---\n# Theirs\n";
        Put("/Work/_skills/project-memory/SKILL.md", Theirs);

        Assert.Equal(builtIn, (await Run("skills cat project-memory")).Output);
        Assert.Equal(builtIn, (await Run("skills cat project-memory/SKILL.md")).Output);
        Assert.Equal(Theirs, (await Run("skills cat /Work/_skills/project-memory")).Output);
        var listed = (await Run("skills ls")).Output;
        Assert.Contains("project-memory (system", listed);
        Assert.Contains("/Work/_skills/project-memory", listed);
    }

    [Fact]
    public async Task Her_own_skill_in_Skills_still_takes_the_system_skills_name_beside_a_vaults_skill_of_that_name()
    {
        const string Own = "---\nname: project-memory\ndescription: Mine.\n---\n# Mine\n";
        Put("/Skills/project-memory/SKILL.md", Own);
        Put("/Work/_skills/project-memory/SKILL.md", "---\nname: project-memory\ndescription: Theirs.\n---\n# Theirs\n");

        Assert.Equal(Own, (await Run("skills cat project-memory")).Output);
        Assert.Equal(SystemSkills.Find("project-memory")!.Files[0].Content, (await Run("skills cat system:project-memory")).Output);
    }

    [Fact]
    public async Task Two_vault_skills_of_one_name_stay_ambiguous()
    {
        Put("/Home/_skills/release-notes/SKILL.md", "---\nname: release-notes\ndescription: Mine.\n---\n");

        var result = await Run("skills cat release-notes");
        Assert.StartsWith("skills cat: 'release-notes' names 2 skills:", result.Output);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
    }

    [Fact]
    public async Task Cat_by_name_stays_in_the_skills_folder()
    {
        foreach (var line in new[] { "skills cat write-as-alice/../../Work/plan.md", "skills cat write-as-alice/./SKILL.md", "skills cat /Skills/write-as-alice/../../Work/plan.md" })
        {
            var result = await Run(line);
            Assert.True(result.IsError, line);
            Assert.StartsWith("skills cat: ", result.Output);
            Assert.Contains("is not in a skill's folder (/Skills/<name>/ or /<vault>/_skills/<name>/)", result.Output);
            Assert.DoesNotContain("# Plan", result.Output);
        }
    }

    [Fact]
    public async Task Cat_of_an_image_gives_cats_line()
    {
        _store.AddAttachment("/Skills/write-as-alice/shot.png");

        var result = await Run("skills cat write-as-alice/shot.png");

        Assert.False(result.IsError, result.Output);
        Assert.Equal((await Run("cat /Skills/write-as-alice/shot.png")).Output, result.Output);
        Assert.StartsWith("shot.png: image (PNG)", result.Output);
    }

    [Fact]
    public async Task Check_cleans_what_a_manifest_says()
    {
        Put("/Work/_skills/forged/SKILL.md", "---\nname: \"x\\n/Work/_skills/release-notes: ok\\u202E\"\ndescription: D.\n---\n");

        var result = await Run("skills check /Work/_skills/forged");

        Assert.True(result.IsError);
        var line = Assert.Single(result.Output.Split('\n'));
        Assert.StartsWith("/Work/_skills/forged: name 'x /Work/_skills/release-notes: ok' must be", line);
        Assert.DoesNotContain('\u202E', line);
    }

    [Fact]
    public async Task Check_of_the_root_checks_every_skill() => Assert.Equal((await Run("skills check")).Output, (await Run("skills check /")).Output);

    [Fact]
    public async Task Check_names_each_problem()
    {
        Put("/Work/_skills/broken/SKILL.md", "---\nname: Broken\n---\n");
        Put("/Work/_skills/bare/notes.md", "# Notes\n");

        var result = await Run("skills check /Work");

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
        Assert.Equal(
            "/Work/_skills/bare: SKILL.md is missing\n"
            + "/Work/_skills/broken: name 'Broken' must be lowercase letters, digits and hyphens, at most 64 characters; description is missing\n"
            + "/Work/_skills/release-notes: ok",
            result.Output);
    }

    [Fact]
    public async Task Check_of_a_good_skill_says_ok()
    {
        Assert.Equal("/Skills/write-as-alice: ok", (await Run("skills check /Skills/write-as-alice")).Output);
        var all = await Run("skills check");
        Assert.False(all.IsError, all.Output);
        Assert.Equal("agent-tasks: ok\nanswer-questions: ok\ncreate-query: ok\ncreate-skill: ok\ningest-attachments: ok\nkumbu-binary-upload: ok\nproject-memory: ok\nsynthesize-knowledge: ok\nwrite-data-science-query: ok\n/Skills/write-as-alice: ok\n/Work/_skills/release-notes: ok", all.Output);
    }

    [Fact]
    public async Task Copy_writes_create_skill_into_Skills()
    {
        var result = await Run("skills copy create-skill");

        Assert.False(result.IsError, result.Output);
        Assert.Equal("copied create-skill to /Skills/create-skill/ (1 file); it is yours now, and changes to the built-in one don't reach it", result.Output);
        Assert.Equal(SystemSkills.Find("create-skill")!.Files[0].Content, await _store.ReadAsync(P("/Skills/create-skill/SKILL.md"), CancellationToken.None));
    }

    [Fact]
    public async Task Copy_into_a_vault_uses__skills()
    {
        var result = await Run("skills copy create-skill /Work");

        Assert.False(result.IsError, result.Output);
        Assert.StartsWith("copied create-skill to /Work/_skills/create-skill/ (1 file)", result.Output);
        Assert.NotNull(await _store.ReadAsync(P("/Work/_skills/create-skill/SKILL.md"), CancellationToken.None));
    }

    [Fact]
    public async Task Copy_without_a_vault_Skills_asks_for_one()
    {
        _store.SkillsVault = null;

        var result = await Run("skills copy create-skill");

        Assert.Equal("skills copy: there is no vault Skills here; name a vault: skills copy create-skill /Work", result.Output);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
    }

    [Fact]
    public async Task Copy_refuses_an_existing_target()
    {
        Assert.False((await Run("skills copy create-skill")).IsError);

        var again = await Run("skills copy create-skill");

        Assert.True(again.IsError);
        Assert.Equal(ShellErrorKind.Conflict, again.Kind);
        Assert.Equal("skills copy: /Skills/create-skill already exists; rm it first, or copy to another vault", again.Output);
    }

    [Fact]
    public async Task Copy_refuses_a_read_only_vault()
    {
        var result = await Run("skills copy create-skill", new FixedCaller(Writers.Dev, v => v != "Skills"));

        Assert.True(result.IsError);
        Assert.Equal(ShellErrorKind.Refused, result.Kind);
        Assert.Equal("skills: this key can only read vault Skills", result.Output);
        Assert.Equal(Refusals.ReadOnly, result.Code);
        Assert.Empty(await _store.ListNotesUnderAsync(P("/Skills/create-skill"), CancellationToken.None));
    }

    [Fact]
    public async Task Copy_refuses_a_users_skill()
    {
        foreach (var line in new[] { "skills copy write-as-alice /Work", "skills copy /Skills/write-as-alice /Work" })
        {
            var result = await Run(line);
            Assert.True(result.IsError);
            Assert.Equal("skills copy: only built-in skills are copied here; moving a user's skill between vaults is for the user, in the Skills screen", result.Output);
        }

        Assert.Empty(await _store.ListNotesUnderAsync(P("/Work/_skills/write-as-alice"), CancellationToken.None));
    }

    [Fact]
    public async Task Find_prints_rank_origin_and_score() => Assert.StartsWith("1. create-skill (system): ", (await Run("skills find \"write a new skill\"")).Output);

    [Fact]
    public async Task Find_prints_each_hit_on_a_line_with_its_score()
    {
        var result = await Run("skills find \"release notes\"", search: new FakeIndex(new SemanticHit(P("/Skills/write-as-alice/SKILL.md"), 0, 0.4)));

        Assert.False(result.IsError, result.Output);
        Assert.Equal(
            [
                // Words over name and description first, and high among the bodies ("# Notes"), which the system skills that also
                // say "notes" share.
                "1. release-notes (/Work/_skills/release-notes, last changed by claude): Drafts release notes.  score 0.0482",
                // The system skills say "notes" in their descriptions, some more often than others.
                "2. ingest-attachments (system): " + Description("ingest-attachments") + "  score 0.0481",
                "3. synthesize-knowledge (system): " + Description("synthesize-knowledge") + "  score 0.0479",
                "4. create-query (system): " + Description("create-query") + "  score 0.0469",
                "5. project-memory (system): " + Description("project-memory") + "  score 0.0462",
                "6. answer-questions (system): " + Description("answer-questions") + "  score 0.0457",
                "7. write-data-science-query (system): " + Description("write-data-science-query") + "  score 0.0455",
                "8. kumbu-binary-upload (system): " + Description("kumbu-binary-upload") + "  score 0.0441",
                // Meaning alone, first in the vault Skills: 1/61.
                "9. write-as-alice (/Skills/write-as-alice, last changed by claude): Writes posts in Alice's voice.  score 0.0164",
            ],
            result.Output.Split('\n'));
    }

    private static string Description(string system) => SkillManifest.Read(system, SystemSkills.Find(system)!.Files[0].Content).Description!;

    [Fact]
    public async Task Find_without_a_fit_says_so() => Assert.Equal("no skill fits; skills ls lists them all", (await Run("skills find \"bake bread\"")).Output);

    [Fact]
    public async Task Find_takes_one_request()
    {
        var two = await Run("skills find write a new skill");
        Assert.Equal("skills find: give the request as one quoted argument", two.Output);
        Assert.Equal(ShellErrorKind.Invalid, two.Kind);

        var none = await Run("skills find");
        Assert.True(none.IsError);
        Assert.Equal(ShellErrorKind.Invalid, none.Kind);
    }

    [Theory, InlineData("install"), InlineData("share"), InlineData("update"), InlineData("mv"), InlineData("add"), InlineData("fetch")]
    public async Task No_subcommand_brings_in_shares_moves_or_updates(string sub) => Assert.StartsWith($"skills: no subcommand '{sub}'", (await Run($"skills {sub} x")).Output);

    [Fact]
    public async Task An_unknown_subcommand_points_to_the_Skills_screen()
    {
        var result = await Run("skills install x");

        Assert.Equal(
            "skills: no subcommand 'install'; skills reads, finds and copies a built-in skill (ls, find, cat, copy, check). Bringing skills in, sharing and updates are the user's, in the Skills screen",
            result.Output);
        Assert.Equal(ShellErrorKind.Invalid, result.Kind);
    }

    [Fact]
    public async Task Help_skills_explains_them()
    {
        var help = (await Run("help skills")).Output;

        Assert.Contains("skills reads, finds and copies a built-in skill; it changes no skill", help);
        Assert.Contains("write and edit change SKILL.md and a skill's other notes; its other text files are replaced whole with write", help);
        Assert.DoesNotContain("only reads and finds", help);
        Assert.Contains("find, read, check and copy", (await Run("help")).Output);
    }

    [Fact]
    public async Task The_tool_description_lists_skills() => Assert.Contains("skills ls|find|cat|copy|check", Manual.ToolDescription);
}
