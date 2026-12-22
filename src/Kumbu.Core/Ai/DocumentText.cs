// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text;
using System.Text.RegularExpressions;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Ai;

/// <summary>
/// The text of a document as its parts come (understanding documents spec §3): a sentence, word or table broken between two
/// goes on, anything else begins a paragraph. It keeps what the next part needs to know of the end, so adding one costs what
/// that part is long, not what the document is.
/// </summary>
public sealed partial class DocumentText
{
    private const int TailLength = 600;

    private readonly StringBuilder _text = new();
    private readonly List<Heading> _open = [];

    /// <summary>The fence of the code block open at the end.</summary>
    private string? _fence;

    /// <summary>The last line, and the first line of the table it belongs to.</summary>
    private string _last = "", _table = "";

    /// <summary>The headings open at the end, outermost first, as Markdown.</summary>
    public IReadOnlyList<string> OpenHeadings => [.. _open.Select(h => $"{new string('#', h.Level)} {h.Text}")];

    /// <summary>The end of the text, for the next call to go on from.</summary>
    public string Tail
    {
        get
        {
            if (_text.Length <= TailLength) return _text.ToString();
            var tail = _text.ToString(_text.Length - TailLength, TailLength);
            if (char.IsLowSurrogate(tail[0])) tail = tail[1..];
            return tail.IndexOf('\n') is >= 0 and var at && at < tail.Length - 1 ? tail[(at + 1)..] : tail;
        }
    }

    public override string ToString() => _text.ToString();

    public void Add(string part)
    {
        // A lone \r ends a line in Markdown too: what stands behind it is read as one here as well.
        part = part.Replace("\r\n", "\n").Replace('\r', '\n').Trim();
        if (part.Length == 0) return;
        // The open fence before the part tells what of it is code; without one, a blank line, so that a rule at its start isn't frontmatter.
        var lines = Lines.Split(part).ToList();
        List<string> read = [_fence ?? "", .. lines, ""];
        var (code, open) = Outline.Fences(read);
        for (var i = 0; i < lines.Count; i++)
        {
            if (!code[i + 1]) lines[i] = CommentRegex().Replace(lines[i], m => m.Value[0] == '<' ? "<\\!--" : m.Value.Replace("%", "\\%"));
        }

        var table = lines.Count - 1;
        while (table > 0 && lines[table - 1].StartsWith('|')) table--;
        var head = lines[table];
        if (_text.Length == 0)
        {
            _text.AppendJoin('\n', lines);
        }
        else if (_fence is not null)
        {
            _text.Append('\n').AppendJoin('\n', lines);
        }
        else if (_last.StartsWith('|') && lines[0].StartsWith('|'))
        {
            // A table that goes on: its header, if repeated, once.
            if (table == 0) head = _table;
            _text.Append('\n').AppendJoin('\n', lines.Count > 1 && lines[0].Trim() == _table.Trim() && RuleRegex().IsMatch(lines[1]) ? lines.Skip(2) : lines);
        }
        else if (char.IsLower(lines[0][0]) && !BlockRegex().IsMatch(_last) && BrokenRegex().IsMatch(_last))
        {
            var hyphen = _last.Length > 1 && _last[^1] == '-' && char.IsLetter(_last[^2]);
            if (hyphen) _text.Length--;
            else _text.Append(' ');
            _text.AppendJoin('\n', lines);
        }
        else
        {
            _text.Append("\n\n").AppendJoin('\n', lines);
        }

        foreach (var h in Outline.Parse(read))
        {
            _open.RemoveAll(o => o.Level >= h.Level);
            _open.Add(h);
        }

        (_fence, _last, _table) = (open[^1], lines[^1], head);
    }

    // What the viewer would take for the start of a comment and hide, with all that follows. Also within code in a line: what
    // the viewer takes for that has rules of its own, and a backslash too many is better than a text half hidden.
    [GeneratedRegex("%{2,}|<!--", RegexOptions.NonBacktracking)]
    private static partial Regex CommentRegex();

    [GeneratedRegex(@"^\|[\s:|-]+\|?\s*$", RegexOptions.NonBacktracking)]
    private static partial Regex RuleRegex();

    // A line no sentence goes on after: a heading, a table, a quote or callout, a figure, a fence.
    [GeneratedRegex(@"^\s*(#|\||>|FIGURE |```|~~~|\$\$)", RegexOptions.NonBacktracking)]
    private static partial Regex BlockRegex();

    [GeneratedRegex(@"[\p{L}\p{N},\-–—)%]$", RegexOptions.NonBacktracking)]
    private static partial Regex BrokenRegex();
}
