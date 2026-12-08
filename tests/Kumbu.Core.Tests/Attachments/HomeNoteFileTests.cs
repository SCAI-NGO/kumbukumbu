// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Attachments;

/// <summary>
/// The vault's home note, kept where Obsidian's Homepage plugin keeps it (<c>.obsidian/plugins/homepage/data.json</c>,
/// ADR 0120), opens the vault for every member, so it is part of the vault's structure: those who may maintain the
/// vault set it.
/// </summary>
public sealed class HomeNoteFileTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;
    private static readonly FakeTimeProvider Time = new(InMemoryNoteStore.Seeded.AddDays(1));

    private const string Path = "/Work/.obsidian/plugins/homepage/data.json";
    private const string Home = "{\"version\": 5, \"homepages\": {\"Main Homepage\": {\"value\": \"Home.md\", \"kind\": \"File\"}}, \"separateMobile\": false}";

    private static (NoteWriter Writer, Shell Shell) Make(AccessLevel level, InMemoryNoteStore store)
    {
        var caller = new FixedCaller("bob", LevelOf: _ => level);
        var writer = new NoteWriter(store, Time, caller);
        return (writer, new Shell(store, writer, new NoteMover(store, Time, caller)));
    }

    private static InMemoryNoteStore Vault()
    {
        var store = new InMemoryNoteStore();
        store.AddVault("Work");
        return store;
    }

    [Fact]
    public async Task A_writer_is_refused_and_told_who_may()
    {
        var (writer, _) = Make(AccessLevel.Write, Vault());

        var written = await writer.WriteAsync(Path, Home, null, Ct);

        Assert.Equal(ShellErrorKind.Refused, written.Kind);
        Assert.Contains("Only those who may maintain *Work* can choose its home note", written.Output);
    }

    [Fact]
    public async Task A_maintainer_sets_and_removes_it()
    {
        var (writer, shell) = Make(AccessLevel.Maintain, Vault());

        var created = await writer.WriteAsync(Path, Home, null, Ct);

        Assert.False(created.IsError, created.Output);
        Assert.False((await shell.RunAsync($"rm {Path}", Ct)).IsError);
    }

    [Fact]
    public async Task A_writer_cant_remove_it_nor_the_folder_holding_it()
    {
        var store = Vault();
        var (maintainer, _) = Make(AccessLevel.Maintain, store);
        Assert.False((await maintainer.WriteAsync(Path, Home, null, Ct)).IsError);
        var (_, shell) = Make(AccessLevel.Write, store);

        Assert.Contains("can choose its home note", (await shell.RunAsync($"rm {Path}", Ct)).Output);
        Assert.True((await shell.RunAsync("rm -r /Work/.obsidian/plugins", Ct)).IsError);
    }

    [Theory]
    [InlineData("not json", "isn't JSON")]
    [InlineData("[1]", "isn't a JSON object")]
    public async Task Content_the_plugin_cant_read_is_refused(string content, string problem)
    {
        var (writer, _) = Make(AccessLevel.Owner, Vault());

        var written = await writer.WriteAsync(Path, content, null, Ct);

        Assert.Equal(ShellErrorKind.Invalid, written.Kind);
        Assert.Contains(problem, written.Output);
    }

    [Fact]
    public async Task No_other_hidden_file_is_created()
    {
        var (writer, _) = Make(AccessLevel.Owner, Vault());

        var written = await writer.WriteAsync("/Work/.obsidian/plugins/other/data.json", "{}", null, Ct);

        Assert.Contains("starts with '.'", written.Output);
    }
}
