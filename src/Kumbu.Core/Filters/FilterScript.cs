// SPDX-License-Identifier: AGPL-3.0-or-later
using Kumbu.Core.Queries;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Filters;

/// <summary>
/// An import filter (import filters spec §4): a Python module whose docstring opens with a YAML header between <c>---</c>
/// lines, <c>type: filter</c>, a <c>description</c> of what it does and when to use it, <c>params:</c> with the queries'
/// schema (ADR 0026) and the hints <c>input</c> and <c>output</c>; the docstring's rest is its prose. A script with
/// problems is still read, so <c>filter inspect</c> can show them, and never run.
/// </summary>
public sealed class FilterScript
{
    private FilterScript(string code, bool marked, string? description, string? input, string? output, IReadOnlyList<QueryParam> parameters, string prose, IReadOnlyList<string> problems)
    {
        Code = code;
        IsMarked = marked;
        Description = description;
        Input = input;
        Output = output;
        Params = parameters;
        Prose = prose;
        Problems = problems;
    }

    /// <summary>The most a filter's code may be: a script, not data.</summary>
    public const int MaxCodeBytes = 256 * 1024;

    public string Code { get; }

    /// <summary>Whether its header says <c>type: filter</c>: what <c>filter ls</c> lists.</summary>
    public bool IsMarked { get; }

    public string? Description { get; }

    public string? Input { get; }

    public string? Output { get; }

    public IReadOnlyList<QueryParam> Params { get; }

    public string Prose { get; }

    /// <summary>What keeps the filter from running, for people; empty when it can run.</summary>
    public IReadOnlyList<string> Problems { get; }

    public static FilterScript Read(string code)
    {
        if (Docstring(code) is not { } docstring)
        {
            return new FilterScript(code, false, null, null, null, [], "", ["The file doesn't start with a docstring whose first line is '---' (a filter's header)."]);
        }

        var lines = Lines.Split(docstring).ToArray();
        var start = 0;
        while (start < lines.Length && lines[start].Trim().Length == 0) start++;
        var end = start < lines.Length && lines[start].Trim() == "---" ? Array.FindIndex(lines, start + 1, l => l.Trim() == "---") : -1;
        if (end < 0)
        {
            return new FilterScript(code, false, null, null, null, [], docstring.Trim(), ["The docstring has no header between two '---' lines."]);
        }

        var header = "---\n" + string.Join('\n', lines[(start + 1)..end]) + "\n---\n";
        var prose = string.Join('\n', lines[(end + 1)..]).Trim('\n', ' ');
        var properties = Properties.Read(header);
        if (properties.Problem is { } problem) return new FilterScript(code, false, null, null, null, [], prose, [problem]);

        var problems = new List<string>();
        var marked = properties.Values.TryGetValue("type", out var type) && type is TextValue { Text: "filter" };
        if (!marked) problems.Add("The header has no 'type: filter'.");
        string? Text(string key)
        {
            if (!properties.Values.TryGetValue(key, out var value)) return null;
            if (value is TextValue { Text: var text }) return text;
            problems.Add($"{key} is not a single text.");
            return null;
        }

        var description = Text("description")?.Trim();
        if (description is null or { Length: 0 }) problems.Add("The header has no description: what the filter does and when to use it.");
        var input = Text("input");
        var output = Text("output");

        IReadOnlyList<QueryParam> parameters = [];
        try
        {
            parameters = Query.Parameters(new QueryNote("filter.md", header, properties));
        }
        catch (QueryError e)
        {
            problems.Add(e.Message);
        }

        foreach (var param in parameters.Where(p => p.Type == PropertyType.Multitext))
            problems.Add($"The parameter '{param.Name}' is a multitext; a filter's parameter takes one value.");

        return new FilterScript(code, marked, description, input, output, parameters, prose, problems);
    }

    /// <summary>The values of its parameters for a run (the defaults for what is left out, null for an optional one
    /// without), each read as its type. Throws <see cref="QueryError"/>: <c>filter</c> when the script has problems, and
    /// <c>unknown-param</c>, <c>missing-param</c> or <c>param-value</c> for the arguments.</summary>
    public IReadOnlyDictionary<string, Value> Bind(IReadOnlyDictionary<string, IReadOnlyList<string>> arguments)
    {
        if (Problems.Count > 0) throw new QueryError("filter", $"The filter can't run: {string.Join(" ", Problems)}", 0);
        return Query.Arguments(Params, arguments, "filter");
    }

    /// <summary>The text of the module's docstring: its first statement, a string literal in triple quotes, after blank
    /// lines and comments (a shebang, an encoding line); null when it doesn't start so.</summary>
    internal static string? Docstring(string code)
    {
        var i = 0;
        if (code.StartsWith('﻿')) i = 1;
        while (i < code.Length)
        {
            if (char.IsWhiteSpace(code[i]))
            {
                i++;
            }
            else if (code[i] == '#')
            {
                while (i < code.Length && code[i] != '\n') i++;
            }
            else
            {
                break;
            }
        }

        // A prefix: r, u, or none; an f-string or bytes is no docstring.
        if (i < code.Length && code[i] is 'r' or 'R' or 'u' or 'U') i++;
        foreach (var quote in (string[])["\"\"\"", "'''"])
        {
            if (string.CompareOrdinal(code, i, quote, 0, 3) != 0) continue;
            var close = code.IndexOf(quote, i + 3, StringComparison.Ordinal);
            return close < 0 ? null : code[(i + 3)..close];
        }

        return null;
    }
}
