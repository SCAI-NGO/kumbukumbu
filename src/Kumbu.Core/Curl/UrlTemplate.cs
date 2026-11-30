// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Queries;

namespace Kumbu.Core.Curl;

/// <summary>A named source's URL with <c>{name}</c> placeholders (named sources spec §4). A placeholder stands only as a
/// whole query value (<c>?from={from}</c>) or a whole path segment (<c>/api/{panel}/data</c>), never in the scheme, host,
/// port, user info, a query key or the fragment, so that a value, escaped as one, can change neither where the server
/// connects nor the shape of the path: a parameter is an agent's input. The URL is <c>https</c> and has no user info.</summary>
public sealed partial class UrlTemplate
{
    private readonly List<(int Index, int Length, string Name, bool Segment)> placeholders;
    private readonly Uri? shape;

    private UrlTemplate(string text, List<(int, int, string, bool)> placeholders, Uri? shape, IReadOnlyList<string> problems)
    {
        Text = text;
        this.placeholders = placeholders;
        this.shape = shape;
        Problems = problems;
    }

    public string Text { get; }

    /// <summary>The names of its placeholders, each once, in the order they are written.</summary>
    public IReadOnlyList<string> Names => placeholders.Select(p => p.Name).Distinct(StringComparer.Ordinal).ToList();

    /// <summary>What keeps it from being bound, for people; empty when it can be.</summary>
    public IReadOnlyList<string> Problems { get; }

    public static UrlTemplate Parse(string text)
    {
        var problems = new List<string>();
        var placeholders = new List<(int, int, string, bool)>();

        var separator = text.IndexOf("://", StringComparison.Ordinal);
        // Where the host ends, as Uri reads it: a backslash ends it too.
        var authorityEnd = separator < 0 ? -1 : text.IndexOfAny(['/', '\\', '?', '#'], separator + 3) is var end and >= 0 ? end : text.Length;
        var fragment = text.IndexOf('#', Math.Max(authorityEnd, 0)) is var hash and >= 0 ? hash : text.Length;
        var queryStart = text.IndexOf('?', Math.Max(authorityEnd, 0)) is var q and >= 0 && q < fragment ? q : fragment;

        if (separator < 0) problems.Add($"'{text}' is no absolute https URL.");
        // Uri drops a dot segment and what comes before it, a bound value included.
        else if (text[authorityEnd..queryStart].Split('/', '\\').Any(s => Uri.UnescapeDataString(s) is "." or ".."))
            problems.Add("The url's path has a . or .. segment; write the path without it.");

        foreach (Match m in Braced().Matches(text))
        {
            var name = m.Groups[1].Value;
            if (!NameShape().IsMatch(name))
            {
                problems.Add($"'{m.Value}' is no placeholder: a {{, a name (a letter or _, then letters, digits or _), a }}.");
                continue;
            }

            if (separator < 0) continue;
            if (m.Index < authorityEnd)
                problems.Add($"{m.Value} stands in the {(m.Index < separator ? "scheme" : "host, port or user info")}; {Where}");
            else if (m.Index >= fragment)
                problems.Add($"{m.Value} stands in the fragment; {Where}");
            else if (m.Index < queryStart)
            {
                if (Whole(text, m, '/', '/', authorityEnd, queryStart)) placeholders.Add((m.Index, m.Length, name, true));
                else problems.Add($"{m.Value} is part of a path segment; {Where}");
            }
            else if (Whole(text, m, '=', '&', queryStart, fragment) && text.IndexOf('=', text.LastIndexOfAny(['?', '&'], m.Index)) == m.Index - 1)
                placeholders.Add((m.Index, m.Length, name, false));
            else
                problems.Add($"{m.Value} is not a whole query value; {Where}");
        }

        if (Stray(text)) problems.Add("The url has a { or } that is no placeholder.");

        // The URL as it is without its placeholders: what scheme, host, port and path every binding must keep.
        var dummy = new StringBuilder(text);
        foreach (var (index, length, _, _) in Enumerable.Reverse(placeholders)) dummy.Remove(index, length).Insert(index, "x");
        Uri? shape = null;
        if (problems.Count == 0)
        {
            if (!Uri.TryCreate(dummy.ToString(), UriKind.Absolute, out shape)) problems.Add($"'{text}' is no absolute URL.");
            else if (shape.Scheme != Uri.UriSchemeHttps) problems.Add($"The url is {shape.Scheme}; a source fetches only from https.");
            else if (shape.UserInfo.Length > 0) problems.Add("The url has user info (name@ or name:password@); a key goes in the settings, never in a URL.");
        }

        return new UrlTemplate(text, placeholders, problems.Count == 0 ? shape : null, problems);
    }

    private const string Where = "a placeholder may only be a whole path segment (/api/{panel}/data) or a whole query value (?from={from}).";

    // Whether the placeholder fills the whole part between the delimiters before it and after it, within the range.
    private static bool Whole(string text, Match m, char before, char after, int start, int end) =>
        m.Index - 1 >= start && text[m.Index - 1] == before && (m.Index + m.Length == end || text[m.Index + m.Length] == after);

    private static bool Stray(string text) => Braced().Replace(text, "").AsSpan().IndexOfAny('{', '}') >= 0;

    /// <summary>The URL with each placeholder's value, escaped as one value (<see cref="Uri.EscapeDataString"/>): a
    /// <c>/</c>, <c>?</c>, <c>#</c>, <c>@</c> or <c>%</c> in it stays part of that value. A path segment's value must not
    /// be empty, hold a <c>/</c> or <c>\</c>, or be <c>.</c> or <c>..</c>, also once decoded as a server may
    /// (<see cref="PathSegment"/>): a server that decodes once more would read it as a change of path
    /// (<see cref="QueryError"/> <c>param-value</c>). Throws
    /// <see cref="InvalidOperationException"/> for a template with problems, or a value missing.</summary>
    public Uri Bind(IReadOnlyDictionary<string, string> values)
    {
        if (shape is null) throw new InvalidOperationException($"The url can't be bound: {string.Join(" ", Problems)}");

        var url = new StringBuilder(Text);
        foreach (var (index, length, name, segment) in Enumerable.Reverse(placeholders))
        {
            var value = values.TryGetValue(name, out var v) ? v : throw new InvalidOperationException($"No value for {{{name}}}.");
            if (segment && (value == "" || PathSegment.Decoded(value).AsSpan().IndexOfAny('/', '\\') >= 0 || PathSegment.StepsAside(value)))
                throw new QueryError("param-value", $"'{value}' is no value for the parameter '{name}': it is one path segment, so not empty, . or .., and without / or \\ (also encoded)", 0) { Param = name };
            url.Remove(index, length).Insert(index, Uri.EscapeDataString(value));
        }

        // Kept by construction; checked all the same, since this is the line between a value and where the server connects.
        var uri = new Uri(url.ToString(), UriKind.Absolute);
        if (uri.Scheme != shape.Scheme || uri.Host != shape.Host || uri.Port != shape.Port || uri.UserInfo != shape.UserInfo
            || uri.Segments.Length != shape.Segments.Length || uri.Fragment != shape.Fragment)
            throw new InvalidOperationException("A value changed the url's host or path.");
        return uri;
    }

    [GeneratedRegex(@"\{([^{}]*)\}")]
    private static partial Regex Braced();

    [GeneratedRegex(@"^[\p{L}_][\p{L}\p{N}_]*$")]
    private static partial Regex NameShape();
}
