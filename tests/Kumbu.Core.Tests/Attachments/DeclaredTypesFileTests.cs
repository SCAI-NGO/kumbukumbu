// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Sh;
using Kumbu.Core.Tests.Fakes;
using Microsoft.Extensions.Time.Testing;

namespace Kumbu.Core.Tests.Attachments;

/// <summary>
/// The vault's <c>.obsidian/types.json</c> decides how every member's queries read their properties, so it is part of the
/// vault's structure: those who may maintain the vault write it, and only as Obsidian reads it (security audit 0.8.0, L8-24).
/// </summary>
public sealed class DeclaredTypesFileTests
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;
    private static readonly FakeTimeProvider Time = new(InMemoryNoteStore.Seeded.AddDays(1));

    private const string Types = "{\"types\": {\"due\": \"date\"}}";

    private static (NoteWriter Writer, Shell Shell) Make(AccessLevel level, InMemoryNoteStore? store = null)
    {
        if (store is null)
        {
            store = new InMemoryNoteStore();
            store.AddVault("Work");
        }

        var caller = new FixedCaller("bob", LevelOf: _ => level);
        var writer = new NoteWriter(store, Time, caller);
        return (writer, new Shell(store, writer, new NoteMover(store, Time, caller)));
    }

    [Fact]
    public async Task A_writer_is_refused_and_told_who_may()
    {
        var (writer, shell) = Make(AccessLevel.Write);

        var written = await writer.WriteAsync("/Work/.obsidian/types.json", Types, null, Ct);
        var declared = await shell.RunAsync("query properties set due date /Work", Ct);

        Assert.Equal(ShellErrorKind.Refused, written.Kind);
        Assert.Contains("Only those who may maintain *Work* can change its property types, .obsidian/types.json", written.Output);
        Assert.Contains("Only those who may maintain *Work* can change its property types", declared.Output);
    }

    [Fact]
    public async Task A_maintainer_writes_appends_and_removes_it()
    {
        var (writer, shell) = Make(AccessLevel.Maintain);

        var created = await writer.WriteAsync("/Work/.obsidian/types.json", Types, null, Ct);
        Assert.False(created.IsError, created.Output);
        Assert.False((await shell.RunAsync("query properties set rating number /Work", Ct)).IsError);
        Assert.False((await shell.RunAsync("rm /Work/.obsidian/types.json", Ct)).IsError);
    }

    [Fact]
    public async Task A_writer_cant_remove_it()
    {
        var store = new InMemoryNoteStore();
        store.AddVault("Work");
        var (maintainer, _) = Make(AccessLevel.Maintain, store);
        Assert.False((await maintainer.WriteAsync("/Work/.obsidian/types.json", Types, null, Ct)).IsError);
        var (_, shell) = Make(AccessLevel.Write, store);

        var removed = await shell.RunAsync("rm /Work/.obsidian/types.json", Ct);

        Assert.True(removed.IsError);
        Assert.Contains("can change its property types", removed.Output);
    }

    [Theory]
    [InlineData("not json at all", "isn't JSON")]
    [InlineData("[1, 2]", "isn't a JSON object")]
    [InlineData("{\"types\": [\"due\"]}", "has types that aren't a JSON object")]
    [InlineData("{\"types\": {\"amount\": \"money\"}}", "declares amount as \"money\", not a type")]
    [InlineData("{\"types\": {\"amount\": 3}}", "declares amount as 3, not a type")]
    public async Task Content_Obsidian_cant_read_is_refused(string content, string problem)
    {
        var (writer, _) = Make(AccessLevel.Owner);

        var written = await writer.WriteAsync("/Work/.obsidian/types.json", content, null, Ct);

        Assert.Equal(ShellErrorKind.Invalid, written.Kind);
        Assert.StartsWith($"write: /Work/.obsidian/types.json {problem}", written.Output);
    }

    [Fact]
    public async Task An_append_that_breaks_it_is_refused()
    {
        var (writer, _) = Make(AccessLevel.Owner);
        var created = await writer.WriteAsync("/Work/.obsidian/types.json", Types, null, Ct);

        var appended = await writer.EditAsync("/Work/.obsidian/types.json", created.Version!.Token, null, "not json", Ct);

        Assert.Equal(ShellErrorKind.Invalid, appended.Kind);
        Assert.Contains("isn't JSON", appended.Output);
    }

    [Fact]
    public async Task A_file_over_256_KB_is_refused()
    {
        var (writer, _) = Make(AccessLevel.Owner);
        var many = string.Join(", ", Enumerable.Range(0, 20_000).Select(i => $"\"p{i}\": \"text\""));

        var written = await writer.WriteAsync("/Work/.obsidian/types.json", $"{{\"types\": {{{many}}}}}", null, Ct);

        Assert.Equal(ShellErrorKind.Invalid, written.Kind);
        Assert.Contains("is larger than 256 KB", written.Output);
    }
}
