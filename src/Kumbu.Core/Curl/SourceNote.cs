// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Queries;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Curl;

/// <summary>A named source (named sources spec §4): a note with <c>type: source</c>, a <c>url</c> with placeholders, an
/// optional <c>target</c> (where <c>curl &lt;source&gt;</c> writes) and <c>format</c> (a hint, shown, never enforced), and
/// <c>params:</c> with the queries' schema (ADR 0026); its prose is its documentation. A source with problems is still
/// read, so <c>curl inspect</c> can show them, and never bound. A name for a URL, never a permission: whether its host
/// may be fetched from is the runner's allowed sites' to say.</summary>
public sealed class SourceNote
{
    private SourceNote(string? url, UrlTemplate? template, string? target, string? format, IReadOnlyList<QueryParam> parameters, string prose, IReadOnlyList<string> problems,
        string? filter = null, IReadOnlyDictionary<string, IReadOnlyList<string>>? filterArgs = null)
    {
        Filter = filter;
        FilterArgs = filterArgs ?? new Dictionary<string, IReadOnlyList<string>>();
        Url = url;
        Template = template;
        Target = target;
        Format = format;
        Params = parameters;
        Prose = prose;
        Problems = problems;
    }

    /// <summary>The url as written, with its placeholders; null when the note has none.</summary>
    public string? Url { get; }

    public UrlTemplate? Template { get; }

    public string? Target { get; }

    public string? Format { get; }

    public IReadOnlyList<QueryParam> Params { get; }

    /// <summary>The filter that runs on what the source fetches (import filters spec §5.1): a name or a path; null for none.</summary>
    public string? Filter { get; }

    /// <summary>The filter's arguments, <c>filter_args:</c>, each value as its text.</summary>
    public IReadOnlyDictionary<string, IReadOnlyList<string>> FilterArgs { get; }

    /// <summary>The note below its frontmatter.</summary>
    public string Prose { get; }

    /// <summary>What keeps the source from running, for people; empty when it can run.</summary>
    public IReadOnlyList<string> Problems { get; }

    /// <summary>Whether the note says it is a source (<c>type: source</c>): what <c>curl ls</c> lists.</summary>
    public static bool IsSource(string content) =>
        Properties.Read(content).Values.TryGetValue("type", out var type) && type is TextValue { Text: "source" };

    public static SourceNote Read(string content)
    {
        var lines = Lines.Split(content);
        var prose = string.Join('\n', lines.Skip(Outline.FrontmatterEnd(lines))).Trim('\n');
        var properties = Properties.Read(content);
        if (properties.Problem is { } problem) return new SourceNote(null, null, null, null, [], prose, [problem]);

        var problems = new List<string>();
        if (!IsSource(content)) problems.Add("The note has no 'type: source' in its frontmatter.");
        string? Text(string key)
        {
            if (!properties.Values.TryGetValue(key, out var value)) return null;
            if (value is TextValue { Text: var text }) return text;
            problems.Add($"{key} is not a single text.");
            return null;
        }

        var url = Text("url");
        var target = Text("target");
        var format = Text("format");
        var filter = Text("filter");
        var filterArgs = new Dictionary<string, IReadOnlyList<string>>(StringComparer.Ordinal);
        if (properties.Values.TryGetValue("filter_args", out var args))
        {
            if (filter is null) problems.Add("filter_args is set without a filter.");
            if (args is ObjectValue { Values: var map })
            {
                foreach (var (name, value) in map)
                {
                    if (value is ListValue or ObjectValue) problems.Add($"filter_args: '{name}' is not a single value.");
                    else filterArgs[name] = [Evaluator.Display(value)];
                }
            }
            else if (args is not NullValue)
            {
                problems.Add("filter_args is not a map of the filter's parameters by name.");
            }
        }

        IReadOnlyList<QueryParam> parameters = [];
        try
        {
            parameters = Query.Parameters(new QueryNote("source.md", content, properties));
        }
        catch (QueryError e)
        {
            problems.Add(e.Message);
        }

        // A value goes into one place of the URL, so a list has nowhere to go.
        foreach (var param in parameters.Where(p => p.Type == PropertyType.Multitext))
            problems.Add($"The parameter '{param.Name}' is a multitext; a source's parameter takes one value.");

        UrlTemplate? template = null;
        if (url is null)
        {
            if (!properties.Values.ContainsKey("url")) problems.Add("The note has no url.");
        }
        else
        {
            template = UrlTemplate.Parse(url);
            problems.AddRange(template.Problems);
            foreach (var name in template.Names.Where(n => parameters.All(p => p.Name != n)))
                problems.Add($"The parameter '{name}' is used in the url and not declared in params.");
            foreach (var param in parameters.Where(p => !template.Names.Contains(p.Name)))
                problems.Add($"The parameter '{param.Name}' is declared and not used in the url.");
        }

        return new SourceNote(url, template, target, format, parameters, prose, problems, filter, filterArgs);
    }

    /// <summary>The URL to fetch with the call's arguments (as for a query: each name a parameter, each value a text read
    /// as its type, a default for what is left out), each value only a value. Throws <see cref="QueryError"/>: <c>source</c>
    /// when the source has problems, and <c>unknown-param</c>, <c>missing-param</c> or <c>param-value</c> for the arguments.</summary>
    public Uri Bind(IReadOnlyDictionary<string, IReadOnlyList<string>> arguments)
    {
        if (Problems.Count > 0 || Template is null) throw new QueryError("source", $"The source can't run: {string.Join(" ", Problems)}", 0);
        var values = Query.Arguments(Params, arguments, "source");
        return Template.Bind(values.ToDictionary(v => v.Key, v => Evaluator.Display(v.Value)));
    }
}
