// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Attachments;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Attachments;

/// <summary>An agent without a shell writes a data file (a CSV of results, say) with <c>write</c>, as it writes a note (ADR 0061).</summary>
public sealed class DataFileWriteTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;
    private static readonly FakeTimeProvider Time = new(InMemoryNoteStore.Seeded.AddDays(1));

    private static VaultPath P(string s) => VaultPath.TryParse(s, out var p) ? p : throw new ArgumentException(s);

    private const string Results = "k,recall,bytes\n4,0.91,96\n8,0.97,192\n";

    private const string Refusal =
        "note names end in .md; write keeps notes, SVGs, data files (.csv, .tsv, .json, .jsonl, .txt, .yaml, .yml, .toml, .xml, .py) and a skill's text files, and other files are uploaded (the upload tool)";

    private static (InMemoryNoteStore Store, NoteWriter Writer, Shell Shell, Replacer Replacer) Make(Func<string, bool>? canWrite = null)
    {
        var store = new InMemoryNoteStore { SkillsVault = "Skills" };
        store.AddVault("Skills"); store.AddVault("Work");
        var caller = new FixedCaller(Writers.Dev, canWrite);
        var writer = new NoteWriter(store, Time, caller);
        return (store, writer, new Shell(store, writer, new NoteMover(store, Time, caller)), new Replacer(store, Time, new Plans(), caller));
    }

    [Fact]
    public async Task Write_creates_a_csv_as_a_text_file_and_replaces_it_with_a_version()
    {
        var (store, writer, shell, _) = Make();

        var created = await writer.WriteAsync("/Work/experiments/k-block.csv", Results, null, Ct);
        Assert.Equal("created /Work/experiments/k-block.csv", created.Output);
        var stored = await store.GetAttachmentAsync(P("/Work/experiments/k-block.csv"), Ct);
        Assert.Equal(AttachmentFormat.TextMediaType, stored!.Current.MediaType);
        Assert.Null(await store.GetAsync(P("/Work/experiments/k-block.csv"), Ct));
        Assert.Equal(Results, (await shell.RunAsync("cat /Work/experiments/k-block.csv", Ct)).Output);

        var again = await writer.WriteAsync("/Work/experiments/k-block.csv", Results, null, Ct);
        Assert.Equal(ShellErrorKind.Conflict, again.Kind);
        Assert.StartsWith("write: /Work/experiments/k-block.csv already exists (version ", again.Output);

        var replaced = await writer.WriteAsync("/Work/experiments/k-block.csv", Results + "16,0.99,384\n", created.Version!.Token, Ct);
        Assert.Equal("wrote /Work/experiments/k-block.csv", replaced.Output);
        var history = (await store.GetAttachmentAsync(P("/Work/experiments/k-block.csv"), Ct))!.History;
        Assert.Equal(created.Version.Token, Assert.Single(history).State.Version);

        var stale = await writer.WriteAsync("/Work/experiments/k-block.csv", Results, created.Version.Token, Ct);
        Assert.Equal(ShellErrorKind.Conflict, stale.Kind);
    }

    [Theory]
    [InlineData("/Work/a.csv")]
    [InlineData("/Work/a.TSV")]
    [InlineData("/Work/a.json")]
    [InlineData("/Work/a.jsonl")]
    [InlineData("/Work/a.txt")]
    [InlineData("/Work/a.yaml")]
    [InlineData("/Work/a.yml")]
    [InlineData("/Work/a.toml")]
    [InlineData("/Work/a.xml")]
    [InlineData("/Work/filters/above.py")]
    public async Task Write_takes_every_data_extension(string path)
    {
        var (store, writer, _, _) = Make();
        var created = await writer.WriteAsync(path, "x\n", null, Ct);
        Assert.False(created.IsError, created.Output);
        Assert.Equal(AttachmentFormat.TextMediaType, (await store.GetAttachmentAsync(P(path), Ct))!.Current.MediaType);
    }

    [Theory]
    [InlineData("/Work/run.sh")]
    [InlineData("/Work/page.html")]
    [InlineData("/Work/tool.bin")]
    [InlineData("/Work/plan")]
    public async Task Write_refuses_other_names_and_says_which_it_takes(string path)
    {
        var (store, writer, _, _) = Make();
        var refused = await writer.WriteAsync(path, "x\n", null, Ct);
        Assert.Equal($"write: {path}: {Refusal}", refused.Output);
        Assert.Null(await store.GetAttachmentAsync(P(path), Ct));
    }

    [Fact]
    public async Task Write_refuses_a_nul_byte_as_it_would_be_kept_as_bytes()
    {
        var (store, writer, _, _) = Make();
        var refused = await writer.WriteAsync("/Work/a.csv", "a\0b", null, Ct);
        Assert.Equal("write: a.csv contains a NUL byte; write keeps text only", refused.Output);
        Assert.Equal(ShellErrorKind.Invalid, refused.Kind);
        Assert.Null(await store.GetAttachmentAsync(P("/Work/a.csv"), Ct));
    }

    [Fact]
    public async Task Write_refuses_a_data_file_over_15_MB()
    {
        var (store, writer, _, _) = Make();
        var refused = await writer.WriteAsync("/Work/big.csv", new string('x', (int)AttachmentFormat.MaxBytes + 1), null, Ct);
        Assert.Equal("write: big.csv is larger than 15 MB, the limit for a file", refused.Output);
        Assert.Null(await store.GetAttachmentAsync(P("/Work/big.csv"), Ct));
    }

    [Fact]
    public async Task Write_replaces_an_uploaded_csv_with_its_version()
    {
        var (store, writer, _, _) = Make();
        var uploaded = await writer.ForAttachments()!.WriteAsync("/Work/a.csv", "a\n1\n"u8.ToArray(), null, null, Ct);
        var replaced = await writer.WriteAsync("/Work/a.csv", "a\n2\n", uploaded.Result.Version!.Token, Ct);
        Assert.Equal("wrote /Work/a.csv", replaced.Output);
    }

    [Fact]
    public async Task Write_refuses_a_read_only_vault()
    {
        var (store, writer, _, _) = Make(canWrite: v => v != "Work");
        Assert.True((await writer.WriteAsync("/Work/a.csv", Results, null, Ct)).IsError);
        Assert.Null(await store.GetAttachmentAsync(P("/Work/a.csv"), Ct));
    }

    [Fact]
    public async Task A_message_is_not_kept_and_the_answer_says_so()
    {
        var (_, writer, _, _) = Make();
        var created = await writer.WriteAsync("/Work/a.csv", Results, null, Ct, message: "first run");
        Assert.Equal("created /Work/a.csv\nmessage not kept: a file's history keeps no messages, only a note's", created.Output);
    }

    [Fact]
    public async Task Edit_appends_rows_to_a_csv_as_a_new_version()
    {
        var (store, writer, shell, _) = Make();
        var created = await writer.WriteAsync("/Work/a.csv", Results, null, Ct);

        var appended = await writer.EditAsync("/Work/a.csv", created.Version!.Token, null, "16,0.99,384\n32,1.00,768", Ct);
        Assert.Equal("appended 2 lines to /Work/a.csv", appended.Output);
        Assert.Equal(Results + "16,0.99,384\n32,1.00,768\n", (await shell.RunAsync("cat /Work/a.csv", Ct)).Output);
        var stored = (await store.GetAttachmentAsync(P("/Work/a.csv"), Ct))!;
        Assert.Equal(appended.Version!.Token, stored.Version);
        Assert.Equal(AttachmentFormat.TextMediaType, stored.Current.MediaType);
        Assert.Equal(created.Version.Token, Assert.Single(stored.History).State.Version);

        var stale = await writer.EditAsync("/Work/a.csv", created.Version.Token, null, "64,1.00,1536", Ct);
        Assert.Equal(ShellErrorKind.Conflict, stale.Kind);
        Assert.StartsWith("edit: /Work/a.csv has changed since version ", stale.Output);
    }

    [Fact]
    public async Task Edit_starts_a_new_line_after_a_file_without_a_final_line_break()
    {
        var (_, writer, shell, _) = Make();
        var created = await writer.WriteAsync("/Work/a.csv", "k,recall\n4,0.91", null, Ct);
        await writer.EditAsync("/Work/a.csv", created.Version!.Token, null, "8,0.97\n", Ct);
        Assert.Equal("k,recall\n4,0.91\n8,0.97\n", (await shell.RunAsync("cat /Work/a.csv", Ct)).Output);
    }

    [Fact]
    public async Task Edit_appends_to_an_uploaded_csv_and_says_a_message_is_not_kept()
    {
        var (_, writer, _, _) = Make();
        var uploaded = await writer.ForAttachments()!.WriteAsync("/Work/a.csv", "a\n1\n"u8.ToArray(), null, null, Ct);
        var appended = await writer.EditAsync("/Work/a.csv", uploaded.Result.Version!.Token, null, "2", Ct, message: "second run");
        Assert.Equal("appended 1 line to /Work/a.csv\nmessage not kept: a file's history keeps no messages, only a note's", appended.Output);
    }

    [Fact]
    public async Task Edit_refuses_what_is_no_append()
    {
        var (_, writer, _, _) = Make();
        var created = await writer.WriteAsync("/Work/a.csv", Results, null, Ct);
        var v = created.Version!.Token;
        const string Only = "edit: a.csv is a data file; edit only appends to it (new_text without old_text), and write replaces it whole";

        Assert.Equal(Only, (await writer.EditAsync("/Work/a.csv", v, "4,", "5,", Ct)).Output);
        Assert.Equal(Only, (await writer.EditManyAsync("/Work/a.csv", v, [new TextEdit("4,", "5,")], Ct)).Output);
        Assert.Equal("edit: a.csv contains a NUL byte; edit keeps text only", (await writer.EditAsync("/Work/a.csv", v, null, "a\0b", Ct)).Output);
        Assert.Equal("edit: /Work/b.csv: No such file or directory", (await writer.EditAsync("/Work/b.csv", v, null, "x", Ct)).Output);
    }

    [Fact]
    public async Task Edit_refuses_a_csv_kept_as_bytes()
    {
        var (_, writer, _, _) = Make();
        var uploaded = await writer.ForAttachments()!.WriteAsync("/Work/a.csv", "a\0b"u8.ToArray(), null, null, Ct);
        var refused = await writer.EditAsync("/Work/a.csv", uploaded.Result.Version!.Token, null, "x", Ct);
        Assert.Equal("edit: a.csv isn't text (it is kept as bytes); replace it whole with write", refused.Output);
    }

    [Fact]
    public async Task Edit_refuses_a_read_only_vault()
    {
        var (store, writer, _, _) = Make(canWrite: v => v != "Work");
        var uploaded = await new NoteWriter(store, Time, new FixedCaller(Writers.Dev)).WriteAsync("/Work/a.csv", Results, null, Ct);
        Assert.True((await writer.EditAsync("/Work/a.csv", uploaded.Version!.Token, null, "x", Ct)).IsError);
        Assert.Equal(uploaded.Version.Token, (await store.GetAttachmentAsync(P("/Work/a.csv"), Ct))!.Version);
    }

    [Fact]
    public async Task Replace_points_to_edit_and_write()
    {
        var (_, writer, _, replacer) = Make();
        await writer.WriteAsync("/Work/a.csv", Results, null, Ct);
        Assert.Equal("replace: a.csv is a data file; append to it with edit, or replace it whole with write", (await replacer.RunAsync("/Work/a.csv", "4", "5", false, null, Ct)).Output);
    }

    [Fact]
    public async Task A_skill_folder_keeps_its_own_rule_for_a_tsv()
    {
        var (store, writer, _, _) = Make();
        var refused = await writer.WriteAsync("/Skills/x/data.tsv", "a\tb\n", null, Ct);
        Assert.Equal($"write: data.tsv: {AttachmentFormat.SkillFolderMessage}", refused.Output);
        Assert.Null(await store.GetAttachmentAsync(P("/Skills/x/data.tsv"), Ct));
    }
}
