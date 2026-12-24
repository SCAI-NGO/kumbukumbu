// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;

namespace Kumbu.Core.Tests.Notes;

public sealed class CopyNamesTests
{
    [Theory]
    [InlineData("/Work/a/Plan (conflict Laptop 2026-10-27 10-15).md", "/Work/a/Plan.md")]
    [InlineData("/Work/Plan (conflict 2026-10-27 10-15).md", "/Work/Plan.md")]
    [InlineData("/Work/shot (conflict My (old) Laptop 2026-10-27 10-15) 2.png", "/Work/shot.png")]
    [InlineData("/Work/Plan (conflict Laptop 2026-10-27 10-15) (conflict 2026-10-28 09-00).md", "/Work/Plan (conflict Laptop 2026-10-27 10-15).md")]
    [InlineData("/Work/Plan.md", null)]
    [InlineData("/Work/Plan (conflict).md", null)]
    [InlineData("/Work/(conflict 2026-10-27 10-15).md", null)]
    [InlineData("/Work/Plan (conflict 2026-10-27 10-15) more.md", null)]
    [InlineData("/Work", null)]
    public void A_conflict_copys_name_leads_to_its_original(string path, string? original)
    {
        Assert.True(VaultPath.TryParse(path, out var copy));

        Assert.Equal(original, CopyNames.ConflictOriginal(copy)?.Value);
    }
}
