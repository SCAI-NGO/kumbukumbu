// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Notes;

/// <summary>Names that read as another name, or that a file system can't store, are not created (security audit 0.8.0, L8-25).</summary>
public class NoteNamesTests
{
    private static VaultPath P(string path) => VaultPath.TryParse(path, out var p) ? p : throw new ArgumentException(path);

    [Theory]
    [InlineData("/Work/invoice\u202Evsc.exe.csv")] // a direction override: shown as invoiceexe.csv
    [InlineData("/Work/a\u200B.csv")] // a zero-width space: a twin of a.csv
    [InlineData("/Work/a\u2066b\u2069.md")]
    [InlineData("/Work/\uFEFFplan.md")]
    [InlineData("/Work/line\u2028break.md")]
    [InlineData("/Work/para\u2029graph.md")]
    [InlineData("/Work/del\u007F.md")]
    [InlineData("/Work/next\u0085line.md")]
    [InlineData("/Work/folder\u202E/plan.md")]
    public void Refuses_a_name_with_a_character_nobody_sees(string path)
    {
        Assert.NotNull(NoteNames.NameProblem(P(path)));
    }

    [Theory]
    [InlineData("/Work/👨\u200D👩\u200D👧 Family.md")] // joined by U+200D
    [InlineData("/Work/می\u200Cخواهم.md")] // U+200C, as Persian writes it
    [InlineData("/Work/🏴\U000E0067\U000E0062\U000E0073\U000E0063\U000E0074\U000E007F Trip.md")] // a subdivision flag's tag characters
    [InlineData("/Work/Café ☕\uFE0F.md")]
    public void Keeps_names_written_with_joiners_and_flags(string path)
    {
        Assert.Null(NoteNames.NameProblem(P(path)));
    }

    [Fact]
    public void Bounds_a_name_at_255_bytes()
    {
        Assert.Null(NoteNames.NameProblem(P($"/Work/{new string('a', 252)}.md")));
        Assert.Equal($"'{new string('a', 40)}…' is longer than 255 bytes, which file systems can't store", NoteNames.NameProblem(P($"/Work/{new string('a', 253)}.md")));
        // Counted in bytes, as file systems store them: 127 two-byte letters and '.md' are 257.
        Assert.NotNull(NoteNames.NameProblem(P($"/Work/{new string('ä', 127)}.md")));
    }
}
