// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Queries;

namespace Kumbu.Core.Tests.Queries;

// The overview the property types screen and the type menu read (queries UI spec 5.8): each property with how its values
// are written, the type declared, which values each type would leave as they are, and the type they look like.
public class PropertyOverviewTests
{
    private static IReadOnlyList<PropertySummary> Of(IReadOnlyDictionary<string, PropertyType> declared, params (string Path, string Frontmatter)[] notes) =>
        PropertyOverview.Of(notes.Select(n => (n.Path, $"---\n{n.Frontmatter}\n---\nText.\n")), declared);

    [Fact]
    public void Each_property_has_its_notes_and_the_kinds_its_values_are_written_as()
    {
        var all = Of(PropertyTypes.None, ("a.md", "due: 2026-12-01\nrating: 4"), ("b.md", "due: soon\nrating: 5"), ("c.md", "rating:"));

        var rating = all.Single(p => p.Name == "rating");
        Assert.Equal(3, rating.Notes);
        Assert.Equal(new Dictionary<string, int> { ["number"] = 2 }, rating.Kinds);
        var due = all.Single(p => p.Name == "due");
        Assert.Equal(new Dictionary<string, int> { ["date"] = 1, ["text"] = 1 }, due.Kinds);
        // Most notes first, then by name, as query properties lists them.
        Assert.Equal(["rating", "due"], all.Select(p => p.Name));
    }

    [Fact]
    public void A_name_in_two_cases_is_two_properties()
    {
        var all = Of(PropertyTypes.None, ("a.md", "born: 1759-11-10"), ("b.md", "Born: about 1450"));

        Assert.Equal(["born", "Born"], all.Select(p => p.Name).Order(StringComparer.OrdinalIgnoreCase).ThenBy(n => n == "Born"));
        Assert.Equal(0, all.Single(p => p.Name == "born").Misfits[PropertyType.Date].Count);
        Assert.Equal(1, all.Single(p => p.Name == "Born").Misfits[PropertyType.Date].Count);
    }

    [Fact]
    public void Misfits_are_the_values_a_type_leaves_as_they_are_by_the_engines_own_conversion()
    {
        var all = Of(PropertyTypes.None, ("a.md", "price: 4.50"), ("b.md", "price: \"7\""), ("c.md", "price: about ten"), ("d.md", "price:"));

        var price = all.Single();
        // "7" written as text is a number once declared one; an empty value fits every type.
        Assert.Equal(1, price.Misfits[PropertyType.Number].Count);
        Assert.Equal([("c.md", "about ten")], price.Misfits[PropertyType.Number].Notes.Select(n => (n.Path, n.Value)));
        Assert.Equal(0, price.Misfits[PropertyType.Text].Count);
        Assert.Equal(3, price.Misfits[PropertyType.Checkbox].Count);
        Assert.Equal(Enum.GetValues<PropertyType>(), price.Misfits.Keys.Order());
    }

    [Fact]
    public void A_misfit_list_names_the_first_20_notes_in_path_order_and_counts_them_all()
    {
        var notes = Enumerable.Range(1, 25).Select(i => ($"n{i:00}.md", "flag: maybe")).ToArray();

        var flag = Of(PropertyTypes.None, notes).Single();

        Assert.Equal(25, flag.Misfits[PropertyType.Checkbox].Count);
        Assert.Equal(Enumerable.Range(1, 20).Select(i => $"n{i:00}.md"), flag.Misfits[PropertyType.Checkbox].Notes.Select(n => n.Path));
    }

    [Fact]
    public void The_declared_type_is_the_vaults_and_a_declared_property_has_no_guess()
    {
        var all = Of(PropertyTypes.Read("{\"types\": {\"rating\": \"text\"}}"), ("a.md", "rating: 4\ndone: true"));

        var rating = all.Single(p => p.Name == "rating");
        Assert.Equal(PropertyType.Text, rating.Declared);
        Assert.Null(rating.Guess);
        Assert.Null(all.Single(p => p.Name == "done").Declared);
    }

    [Theory]
    [InlineData("v: true", "v: false", PropertyType.Checkbox)]
    [InlineData("v: 4", "v: \"5\"", PropertyType.Number)]
    [InlineData("v: 2026-12-01", "v: 2026-12-02", PropertyType.Date)]
    [InlineData("v: 2026-12-01", "v: 2026-12-02T10:00", PropertyType.Datetime)]
    [InlineData("v: [a, b]", "v: [c]", PropertyType.Multitext)]
    [InlineData("v: hello", "v: 4", PropertyType.Text)]
    [InlineData("v: [a]", "v: hello", PropertyType.Multitext)]
    public void An_undeclared_property_looks_like_the_narrowest_type_all_its_values_fit(string first, string second, PropertyType guess)
    {
        Assert.Equal(guess, Of(PropertyTypes.None, ("a.md", first), ("b.md", second)).Single().Guess);
    }

    [Theory]
    [InlineData("v: {a: 1}", "v: hello")]
    [InlineData("v:", "v:")]
    public void Values_no_one_type_fits_or_none_at_all_suggest_nothing(string first, string second)
    {
        Assert.Null(Of(PropertyTypes.None, ("a.md", first), ("b.md", second)).Single().Guess);
    }
}
