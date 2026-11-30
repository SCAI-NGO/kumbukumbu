// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Curl;
using Kumbu.Core.Paths;
using Kumbu.Core.Queries;
using Kumbu.Core.Tests.Fakes;

namespace Kumbu.Core.Tests.Curl;

// A named source (named sources spec §4): its note, its parameters with the queries' schema, and how it is found.
public class SourceNoteTests
{
    private const string Heating = """
        ---
        type: source
        url: https://grafana.example.com/api/ds/query?from={from}&to={to}&panel=heating
        target: /Data/heating.csv
        format: csv
        params:
          from: { type: text, default: now-7d, description: Start in Grafana's syntax }
          to:   { type: text, default: now }
        ---
        # Heating

        The heating's temperatures from Grafana.
        """;

    private static Dictionary<string, IReadOnlyList<string>> Args(params (string Name, string Value)[] args) =>
        args.ToDictionary(a => a.Name, a => (IReadOnlyList<string>)[a.Value]);

    [Fact]
    public void Reads_the_url_target_format_parameters_and_prose()
    {
        var source = SourceNote.Read(Heating);

        Assert.Empty(source.Problems);
        Assert.Equal("https://grafana.example.com/api/ds/query?from={from}&to={to}&panel=heating", source.Url);
        Assert.Equal("/Data/heating.csv", source.Target);
        Assert.Equal("csv", source.Format);
        Assert.Equal(["from", "to"], source.Params.Select(p => p.Name));
        Assert.Equal("Start in Grafana's syntax", source.Params[0].Description);
        Assert.Equal("# Heating\n\nThe heating's temperatures from Grafana.", source.Prose);
    }

    [Fact]
    public void Binds_the_defaults_and_the_given_values()
    {
        var source = SourceNote.Read(Heating);

        Assert.Equal("https://grafana.example.com/api/ds/query?from=now-7d&to=now&panel=heating", source.Bind(Args()).AbsoluteUri);
        Assert.Equal("https://grafana.example.com/api/ds/query?from=now-30d&to=now&panel=heating", source.Bind(Args(("from", "now-30d"))).AbsoluteUri);
    }

    [Fact]
    public void A_value_is_only_ever_a_value()
    {
        var uri = SourceNote.Read(Heating).Bind(Args(("from", "a/b?c#d@e%2F")));

        Assert.Equal("grafana.example.com", uri.Host);
        Assert.Equal("?from=a%2Fb%3Fc%23d%40e%252F&to=now&panel=heating", uri.Query);
    }

    [Fact]
    public void Checks_the_types_as_a_query_does()
    {
        var source = SourceNote.Read("""
            ---
            type: source
            url: https://api.example.com/{kind}/readings?day={day}&limit={limit}&raw={raw}
            params:
              day: { type: date, required: true }
              limit: { type: number, min: 1, max: 100, default: 10 }
              kind: { type: text, options: [heating, water], default: heating }
              raw: { type: checkbox, default: false }
            ---
            """);
        Assert.Empty(source.Problems);

        Assert.Equal("https://api.example.com/water/readings?day=2026-11-30&limit=5&raw=true",
            source.Bind(Args(("day", "2026-11-30"), ("limit", "5"), ("kind", "water"), ("raw", "true"))).AbsoluteUri);
        Assert.Equal("https://api.example.com/heating/readings?day=2026-11-30&limit=10&raw=false", source.Bind(Args(("day", "2026-11-30"))).AbsoluteUri);
        Assert.Equal("missing-param", Assert.Throws<QueryError>(() => source.Bind(Args())).Code);
        Assert.Equal("param-value", Assert.Throws<QueryError>(() => source.Bind(Args(("day", "yesterday")))).Code);
        Assert.Equal("param-value", Assert.Throws<QueryError>(() => source.Bind(Args(("day", "2026-11-30"), ("limit", "1000")))).Code);
        Assert.Equal("param-value", Assert.Throws<QueryError>(() => source.Bind(Args(("day", "2026-11-30"), ("limit", "ten")))).Code);
        Assert.Equal("param-value", Assert.Throws<QueryError>(() => source.Bind(Args(("day", "2026-11-30"), ("kind", "../admin")))).Code);
        var unknown = Assert.Throws<QueryError>(() => source.Bind(Args(("day", "2026-11-30"), ("host", "evil.example.org"))));
        Assert.Equal("unknown-param", unknown.Code);
        Assert.Contains("source", unknown.Message);
    }

    [Fact]
    public void Reports_an_undeclared_placeholder_and_an_unused_parameter()
    {
        var source = SourceNote.Read("""
            ---
            type: source
            url: https://api.example.com/data?from={from}&to={to}
            params:
              from: { type: text }
              panel: { type: text }
            ---
            """);

        Assert.Contains(source.Problems, p => p.Contains("'to'") && p.Contains("declared"));
        Assert.Contains(source.Problems, p => p.Contains("'panel'") && p.Contains("used"));
        Assert.Equal("source", Assert.Throws<QueryError>(() => source.Bind(Args(("from", "a"), ("to", "b")))).Code);
    }

    [Theory]
    [InlineData("---\ntype: source\nurl: http://api.example.com/data\n---\n")]
    [InlineData("---\ntype: source\nurl: https://{host}/data\nparams:\n  host: { type: text }\n---\n")]
    [InlineData("---\ntype: source\n---\n")]
    [InlineData("---\ntype: source\nurl: [https://api.example.com/data]\n---\n")]
    [InlineData("---\ntype: source\nurl: https://api.example.com/data\nparams: 3\n---\n")]
    [InlineData("---\ntype: source\nurl: https://api.example.com/data\nparams:\n  a: { type: colour }\n---\n")]
    [InlineData("---\ntype: source\nurl: https://api.example.com/data?a={a}\nparams:\n  a: { type: multitext }\n---\n")]
    [InlineData("---\ntype: query\nurl: https://api.example.com/data\n---\n")]
    [InlineData("---\ntype: source\nurl: https://api.example.com/data\ntarget: [a, b]\n---\n")]
    public void Reports_what_keeps_a_source_from_running(string content)
    {
        var source = SourceNote.Read(content);

        Assert.NotEmpty(source.Problems);
        Assert.Equal("source", Assert.Throws<QueryError>(() => source.Bind(Args())).Code);
    }

    [Theory]
    [InlineData("---\ntype: source\nurl: https://a.example.com\n---\n", true)]
    [InlineData("---\ntype: query\n---\n", false)]
    [InlineData("type: source\n", false)]
    [InlineData("# Source\n", false)]
    public void A_source_says_it_is_one(string content, bool isSource)
    {
        Assert.Equal(isSource, SourceNote.IsSource(content));
    }

    private readonly InMemoryNoteStore _store = new(
        ("/V/Sources/Heating.md", Heating),
        ("/V/Sources/Water.md", "---\ntype: source\nurl: https://api.example.com/water\n---\n"),
        ("/V/Sources/Plain.md", "# Plain\n\nA note about sources, not one.\n"),
        ("/W/Sources/water.md", "---\ntype: source\nurl: https://api.example.com/water2\n---\n"),
        ("/V/_archive/Old.md", "---\ntype: source\nurl: https://api.example.com/old\n---\n"));

    [Fact]
    public async Task Lists_the_sources_below_a_path_in_path_order_without_the_archive()
    {
        var sources = new Sources(_store);

        Assert.Equal(["/V/Sources/Heating.md", "/V/Sources/Water.md", "/W/Sources/water.md"],
            (await sources.ListAsync(VaultPath.Root, TestContext.Current.CancellationToken)).Select(s => s.Path.Value));
        Assert.Equal(["/V/Sources/Heating.md", "/V/Sources/Water.md"],
            (await sources.ListAsync(VaultPath.Root.Child("V"), TestContext.Current.CancellationToken)).Select(s => s.Path.Value));
    }

    [Fact]
    public async Task Finds_a_source_by_its_unique_file_name_ignoring_case_or_by_its_path()
    {
        var sources = new Sources(_store);

        var (byName, _) = await sources.FindAsync("heating", TestContext.Current.CancellationToken);
        Assert.Equal("/V/Sources/Heating.md", byName!.Path.Value);
        Assert.Equal("csv", byName.Source.Format);

        var (byPath, _) = await sources.FindAsync("/W/Sources/water.md", TestContext.Current.CancellationToken);
        Assert.Equal("https://api.example.com/water2", byPath!.Source.Url);
    }

    [Fact]
    public async Task Reports_an_ambiguous_name_and_a_missing_one()
    {
        var sources = new Sources(_store);

        var (ambiguous, twice) = await sources.FindAsync("WATER", TestContext.Current.CancellationToken);
        Assert.Null(ambiguous);
        Assert.Contains("names 2 sources", twice!.Output);
        Assert.Contains("/V/Sources/Water.md", twice.Output);
        Assert.Contains("/W/Sources/water.md", twice.Output);

        var (missing, none) = await sources.FindAsync("Gas", TestContext.Current.CancellationToken);
        Assert.Null(missing);
        Assert.Contains("no source named 'Gas'", none!.Output);

        var (gone, noFile) = await sources.FindAsync("/V/Sources/Gas.md", TestContext.Current.CancellationToken);
        Assert.Null(gone);
        Assert.Contains("No such file", noFile!.Output);
    }

    [Fact]
    public async Task A_note_named_by_path_that_is_no_source_has_that_as_its_problem()
    {
        var (found, _) = await new Sources(_store).FindAsync("/V/Sources/Plain.md", TestContext.Current.CancellationToken);

        Assert.Contains(found!.Source.Problems, p => p.Contains("type: source"));
    }
}
