// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.Json;
using Kumbu.Core.Board;
using Kumbu.Core.Notes;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Wikipedia;

namespace Kumbu.Core.Tests.Wikipedia;

/// <summary>What an article takes from its Wikidata item's statements, in the shapes <c>wbgetentities</c> answers
/// (Wikidata properties design §3).</summary>
public sealed class WikidataFactsTests
{
    private static object Statement(object? value, string rank = "normal", string? at = null) => new
    {
        mainsnak = value is null ? (object)new { snaktype = "somevalue" } : new { snaktype = "value", datavalue = new { value } },
        type = "statement",
        rank,
        qualifiers = at is null ? null : new { P585 = new[] { new { snaktype = "value", datavalue = new { value = Time(at) } } } },
    };

    private static object Item(string id, string rank = "normal") => Statement(new Dictionary<string, object> { ["entity-type"] = "item", ["id"] = id }, rank);

    private static object Time(string time, int precision = 11) =>
        new { time = time + "T00:00:00Z", timezone = 0, before = 0, after = 0, precision, calendarmodel = "http://www.wikidata.org/entity/Q1985727" };

    private static object Amount(string amount, string unit = "1") => new { amount, unit };

    private static IReadOnlyList<SourceFact> Read(params (string Property, object[] Statements)[] claims) =>
        WikidataFacts.Read(JsonSerializer.SerializeToElement(
            claims.ToDictionary(c => c.Property, c => c.Statements),
            new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull }));

    private static string[] Written(IReadOnlyList<SourceFact> facts) => [.. facts.Select(f => $"{f.Name}={string.Join("|", f.Values)}")];

    private static string Note(string language, IReadOnlyList<SourceFact> facts, params KeyValuePair<string, string>[] infobox) => ArticleNote.Compose(
        new NoteSource("wikipedia", "Q1", new Dictionary<string, SourceLanguage> { [language] = new("X", 1, DateTime.UnixEpoch) }, language,
            new Dictionary<string, string> { [language] = "Text" }, Facts: new SourceFacts(7, facts)),
        language, "Text\n", infobox);

    [Theory]
    [InlineData("+1759-11-10", 11, "born=1759-11-10", "born_year=1759")]
    [InlineData("+1759-11-00", 10, "born_year=1759")]
    [InlineData("+1759-00-00", 9, "born_year=1759")]
    [InlineData("+1759-01-01", 9, "born_year=1759")]
    [InlineData("+0043-03-20", 11, "born=0043-03-20", "born_year=43")]
    [InlineData("-0427-00-00", 9, "born_year=-427")]
    [InlineData("-0043-01-03", 11, "born_year=-43")]
    [InlineData("+1500-02-29", 11, "born_year=1500")]
    [InlineData("+1750-00-00", 8)]
    [InlineData("-13798000000-00-00", 3)]
    [InlineData("nonsense", 11)]
    public void A_date_is_written_when_its_day_is_known_and_its_year_beside_it(string time, int precision, params string[] expected) =>
        Assert.Equal(expected, Written(Read(("P569", [Statement(Time(time, precision))]))));

    [Fact]
    public void Only_the_best_statements_count()
    {
        Assert.Equal(["occupation=Q2"], Written(Read(("P106", [Item("Q1"), Item("Q2", "preferred"), Item("Q3", "deprecated")]))));
        Assert.Equal(["occupation=Q1|Q4"], Written(Read(("P106", [Item("Q1"), Statement(null), Item("Q4"), Item("Q1"), Item("Q3", "deprecated")]))));
        Assert.Empty(Read(("P106", [Item("Q3", "deprecated")]), ("P999", [Item("Q1")])));
    }

    [Fact]
    public void A_population_is_the_most_recent_count_without_a_unit()
    {
        var facts = Read(("P1082", [Statement(Amount("+5")), Statement(Amount("+64727"), at: "+2012-12-31"), Statement(Amount("+65228"), at: "+2020-12-31"), Statement(Amount("+9", "http://www.wikidata.org/entity/Q11573"), at: "+2022-01-01")]));

        Assert.Equal(["population=65228"], Written(facts));
        Assert.Equal(["population=9000"], Written(Read(("P1082", [Statement(Amount("+500"), at: "-0100-00-00"), Statement(Amount("+9000"), at: "+2020-00-00")]))));
    }

    [Fact]
    public void Coordinates_are_the_earths()
    {
        object Place(double latitude, string globe) => Statement(new { latitude, longitude = 11.3288888, altitude = (string?)null, globe = "http://www.wikidata.org/entity/" + globe });

        Assert.Equal(["coordinates=50.98139, 11.32889"], Written(Read(("P625", [Place(50.981388888, "Q2")]))));
        Assert.Empty(Read(("P625", [Place(50.9, "Q405"), Place(91, "Q2")])));
    }

    [Fact]
    public void An_event_of_one_day_starts_at_its_point_in_time()
    {
        Assert.Equal(["start=1815-06-18", "start_year=1815"], Written(Read(("P585", [Statement(Time("+1815-06-18"))]))));
        // One start, not the year of one and the day of the other.
        Assert.Equal(["start_year=1789"], Written(Read(("P580", [Statement(Time("+1789-00-00", 9))]), ("P585", [Statement(Time("+1789-07-14"))]))));
    }

    [Fact]
    public void Values_and_names_are_capped()
    {
        object[] Items(int from, int count) => [.. Enumerable.Range(from, count).Select(i => Item("Q" + i))];
        string[] lists = ["P31", "P19", "P20", "P27", "P106", "P17", "P50"];

        var facts = Read([.. lists.Select((p, i) => (p, Items(1 + i * 20, 15)))]);

        Assert.Equal(WikidataFacts.MaxValues, facts[0].Values.Count);
        Assert.Equal(WikidataFacts.MaxNames, WikidataFacts.Ids(facts).Count);
    }

    [Fact]
    public void Names_are_one_clean_line_and_an_item_without_one_is_left_out()
    {
        var facts = Read(("P106", [Item("Q1"), Item("Q2"), Item("Q3"), Item("Q4")]), ("P19", [Item("Q5")]), ("P27", [Item("Q1|Q2"), Item("../x")]));

        var named = WikidataFacts.Named(facts, new Dictionary<string, string> { ["Q1"] = " poet\n---\u202E: x ", ["Q2"] = "poet --- x", ["Q3"] = new string('a', 500), ["Q4"] = "\u0000" });

        Assert.Equal(["occupation=poet ---: x|poet --- x|" + new string('a', 200)], Written(named));
    }

    [Fact]
    public void A_strange_answer_has_no_facts()
    {
        foreach (var json in new[] { "[]", """{"P569":{}}""", """{"P569":[1,{"rank":"normal"},{"rank":"normal","mainsnak":[]},{"rank":"normal","mainsnak":{"snaktype":"value","datavalue":{"value":"x"}}}],"P1082":[{"rank":"normal","mainsnak":{"snaktype":"value","datavalue":{"value":{"amount":"+1.5","unit":"1"}}}}]}""" })
        {
            using var document = JsonDocument.Parse(json);
            Assert.Empty(WikidataFacts.Read(document.RootElement));
        }
    }

    /// <summary>A fact must never put an article on the calendar, the board or in an agent's hands.</summary>
    [Fact]
    public void No_fact_takes_a_key_that_means_something() => Assert.DoesNotContain(WikidataFacts.Names, ArticleNote.Reserved.Contains);

    [Fact]
    public void Facts_stand_before_the_infobox_and_win_over_a_label_of_their_name()
    {
        var note = Note("en",
            [new("is_a", ["human"]), new("born", ["1759-11-10"]), new("born_year", ["1759"]), new("occupation", ["poet", "no: \"y\""]), new("coordinates", ["50.9, 11.3"]), new("unknown", ["x"])],
            // Genre isn't among his facts: the label's text would make it a list in one article and a text in another.
            new("Occupation", "Poet, playwright"), new("Genre", "Drama"), new("Spouse", "Charlotte"));

        Assert.Null(Frontmatter.Read(note).Problem);
        var read = Properties.Read(note).Values;
        Assert.Equal(["wikidata", "wikipedia", "revision", "language", "licence", "is_a", "born", "born_year", "occupation", "coordinates", "Spouse"], read.Keys);
        Assert.IsType<ListValue>(read["is_a"]);
        Assert.IsType<DateValue>(read["born"]);
        Assert.Equal(new NumberValue(1759), read["born_year"]);
        Assert.Equal([new TextValue("poet"), new TextValue("no: \"y\"")], Assert.IsType<ListValue>(read["occupation"]).Items);
        Assert.Equal(new TextValue("50.9, 11.3"), read["coordinates"]);
    }

    /// <summary>Without a fact to show, the German text stays, but the English one loses its label: search embeds it anew.</summary>
    [Fact]
    public void Facts_that_change_another_languages_text_alone_change_the_full_version()
    {
        var at = new DateTime(2037, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var before = new NoteSource(
            NoteSources.Wikipedia, "Q1", new Dictionary<string, SourceLanguage> { ["de"] = new("Dichter", 1, at), ["en"] = new("Poet", 1, at) }, "de",
            new Dictionary<string, string> { ["de"] = "Text.\n", ["en"] = "---\nBorn: about 1450\n---\n\nText.\n" });
        var after = before with { Facts = new SourceFacts(1, []) };
        Assert.True(VaultPath.TryParse("/Work/Dichter.md", out var path));
        StoredNote Stored(NoteSource source) => new(path!, ArticleNote.Compose(source, "de", "Text.\n", []), 1, "Wikipedia", at, [], Source: source);

        Assert.Equal(Stored(before).Version, Stored(after).Version);
        Assert.NotEqual(ArticleNote.Alternates(before), ArticleNote.Alternates(after));
        Assert.NotEqual(ArticleNote.FullVersion(Stored(before)), ArticleNote.FullVersion(Stored(after)));
    }

    [Fact]
    public void One_query_reads_articles_in_any_language()
    {
        QueryNote Article(string path, string language, params SourceFact[] facts)
        {
            var content = Note(language, facts, new KeyValuePair<string, string>("Geboren", "irgendwann"));
            return new QueryNote(path, content, Properties.Read(content, PropertyTypes.None));
        }

        QueryNote[] notes =
        [
            Article("Schiller.md", "de", new("born", ["1759-11-10"]), new("born_year", ["1759"]), new("occupation", ["poet", "playwright"])),
            Article("Plato.md", "en", new("born_year", ["-427"]), new("occupation", ["philosopher", "poet"])),
            Article("Rand.md", "en", new("born", ["1905-02-02"]), new("born_year", ["1905"]), new("occupation", ["novelist"])),
            Article("Weimar.md", "de", new SourceFact("population", ["65228"])),
        ];

        var query = Base.Parse("filters:\n  and:\n    - born_year < 1800\n    - occupation.contains(\"poet\")\nviews:\n  - type: table\n    name: Poets\n    sort:\n      - property: born_year\n        direction: ASC\n");

        Assert.Equal(["Plato.md", "Schiller.md"], query.Run(null, notes, null, new DateTime(2037, 1, 1), TestContext.Current.CancellationToken).Rows.Select(r => r.Note.Path));
    }
}
