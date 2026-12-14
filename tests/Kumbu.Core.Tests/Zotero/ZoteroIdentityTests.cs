// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Zotero;

namespace Kumbu.Core.Tests.Zotero;

public sealed class ZoteroIdentityTests
{
    [Theory]
    [InlineData("10.1234/ABC", "10.1234/abc")]
    [InlineData("https://doi.org/10.1234/ABC", "10.1234/abc")]
    [InlineData("  doi:10.1234/Abc ", "10.1234/abc")]
    [InlineData("http://dx.doi.org/10.1234/abc", "10.1234/abc")]
    [InlineData("not a doi", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Doi_is_lower_case_without_resolver(string? input, string? expected) => Assert.Equal(expected, ZoteroIdentity.Doi(input));

    [Theory]
    [InlineData("0306406152", "9780306406157")]
    [InlineData("0-306-40615-2", "9780306406157")]
    [InlineData("0 306 40615 2", "9780306406157")]
    [InlineData("978-0-306-40615-7", "9780306406157")]
    [InlineData("978 0 306 40615 7", "9780306406157")]
    [InlineData("0-8044-2957-X", "9780804429573")]
    [InlineData("0306406152 3-16-148410-0", "9780306406157")]
    [InlineData("nonsense; 978-0-306-40615-7", "9780306406157")]
    [InlineData("10.1234/5678901234", null)]
    [InlineData("", null)]
    public void Isbn_is_thirteen_digits(string input, string? expected) => Assert.Equal(expected, ZoteroIdentity.Isbn13(input));
}
