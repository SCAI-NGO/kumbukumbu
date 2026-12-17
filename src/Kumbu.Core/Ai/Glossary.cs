// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Text.RegularExpressions;
using Kumbu.Core.Sections;
using Kumbu.Core.Sh;

namespace Kumbu.Core.Ai;

/// <summary>A name or term and what it is (AI actions spec §5); <paramref name="Note"/> may be empty.</summary>
public sealed record GlossaryTerm(string Term, string Note);

/// <summary>One row of fixed translations: the term and its entry per target column, null where empty.</summary>
public sealed record TranslationRow(string Term, IReadOnlyList<string?> Entries)
{
    /// <summary>A row with no entries is never translated, in any language.</summary>
    public bool Never => Entries.All(e => e is null);

    public string? For(int column) => column >= 0 && column < Entries.Count ? Entries[column] : null;
}

/// <summary>Fixed translations: the target columns (headers after "Term") and the rows.</summary>
public sealed record TranslationTable(IReadOnlyList<string> Targets, IReadOnlyList<TranslationRow> Rows)
{
    public static readonly TranslationTable Empty = new([], []);

    /// <summary>The column of a target, matched case-insensitively by name or by language code (<c>en</c> is
    /// "English"); -1 for none.</summary>
    public int Column(string target)
    {
        var wanted = Languages.Names(target.Trim());
        for (var i = 0; i < Targets.Count; i++)
        {
            if (Languages.Names(Targets[i]).Overlaps(wanted)) return i;
        }

        return -1;
    }

    public TranslationTable Concat(TranslationTable other)
    {
        if (other.Rows.Count == 0) return this;
        if (Rows.Count == 0) return other;
        // Columns are joined by name; a row keeps its entries under the joined headers.
        var targets = Targets.ToList();
        foreach (var t in other.Targets) if (new TranslationTable(targets, []).Column(t) < 0) targets.Add(t);
        var joined = new TranslationTable(targets, []);
        var rows = Rows.Select(r => Remap(r, this, joined)).Concat(other.Rows.Select(r => Remap(r, other, joined))).ToList();
        return joined with { Rows = rows };
    }

    private static TranslationRow Remap(TranslationRow row, TranslationTable from, TranslationTable to)
    {
        var entries = new string?[to.Targets.Count];
        for (var i = 0; i < from.Targets.Count; i++) entries[to.Column(from.Targets[i])] = row.For(i);
        return new TranslationRow(row.Term, entries);
    }
}

/// <summary>
/// Glossaries and fixed translations (AI actions spec §5): Markdown tables, read leniently (a list of terms too), the
/// frontmatter skipped. A note that yields nothing gives its <c>problem</c> and adds nothing.
/// </summary>
public static partial class Glossary
{
    public const int MaxTerms = 300;

    /// <summary>The longest term and the longest note or translation entry, as for the personal glossary: a longer one,
    /// which a vault's writer could put into every member's system text, is left out, whole (cut, it could mean something
    /// else), and the note's problem says so.</summary>
    public const int MaxTerm = 100;

    public const int MaxNote = 200;

    public static IReadOnlyList<GlossaryTerm> ParseTerms(string content, out string? problem)
    {
        var terms = new List<GlossaryTerm>();
        foreach (var line in Body(content))
        {
            if (Cells(line) is { } cells)
            {
                if (cells.Count == 0 || IsHeader(cells[0]) || string.IsNullOrWhiteSpace(cells[0])) continue;
                terms.Add(new GlossaryTerm(Clean(cells[0]), cells.Count > 1 ? Clean(cells[1]) : ""));
            }
            else if (ListItem().Match(line) is { Success: true } item)
            {
                var text = item.Groups[1].Value.Trim();
                var split = Separator().Match(text);
                terms.Add(split.Success
                    ? new GlossaryTerm(Clean(text[..split.Index]), Clean(text[(split.Index + split.Length)..]))
                    : new GlossaryTerm(Clean(text), ""));
            }
        }

        var kept = terms.Where(t => t.Term.Length is > 0 and <= MaxTerm && t.Note.Length <= MaxNote).ToList();
        var left = terms.Count(t => t.Term.Length > MaxTerm || t.Note.Length > MaxNote);
        problem = terms.Count == 0 ? "No table or list of terms was found."
            : left > 0 ? $"{(left == 1 ? "1 term is" : $"{left} terms are")} left out: a term is at most {MaxTerm} characters, its note at most {MaxNote}."
            : null;
        return kept;
    }

    public static TranslationTable ParseTranslations(string content, out string? problem)
    {
        List<string>? targets = null;
        var rows = new List<TranslationRow>();
        var left = 0;
        foreach (var line in Body(content))
        {
            if (Cells(line) is not { Count: > 0 } cells) continue;
            if (targets is null)
            {
                targets = cells.Skip(1).Select(Clean).ToList();
                continue;
            }

            if (string.IsNullOrWhiteSpace(cells[0])) continue;
            var entries = targets.Select((_, i) => i + 1 < cells.Count && Clean(cells[i + 1]) is { Length: > 0 } e ? e : null).ToList();
            var term = Clean(cells[0]);
            if (term.Length > MaxTerm || entries.Any(e => e?.Length > MaxNote))
            {
                left++;
                continue;
            }

            rows.Add(new TranslationRow(term, entries));
        }

        problem = targets is null ? "No table of translations was found."
            : left > 0 ? $"{(left == 1 ? "1 row is" : $"{left} rows are")} left out: a term is at most {MaxTerm} characters, an entry at most {MaxNote}."
            : null;
        return new TranslationTable(targets ?? [], rows);
    }

    /// <summary>The vault's terms first, then the personal ones it doesn't hold (case-insensitively), at most
    /// <paramref name="max"/>.</summary>
    public static IReadOnlyList<GlossaryTerm> Merge(IEnumerable<GlossaryTerm> vault, IEnumerable<GlossaryTerm> personal, int max)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        return vault.Concat(personal).Where(t => seen.Add(t.Term)).Take(max).ToList();
    }

    private static IEnumerable<string> Body(string content)
    {
        var lines = Lines.Split(content.Replace("\r\n", "\n"));
        return lines.Skip(Outline.FrontmatterEnd(lines));
    }

    /// <summary>The cells of a table row, or null for a line that isn't one; a separator row has no cells.</summary>
    private static List<string>? Cells(string line)
    {
        var t = line.Trim();
        if (!t.StartsWith('|')) return null;
        if (SeparatorRow().IsMatch(t)) return [];
        var inner = t.Trim('|');
        return inner.Split('|').Select(c => c.Trim()).ToList();
    }

    private static bool IsHeader(string cell) => cell.Trim().Equals("Term", StringComparison.OrdinalIgnoreCase);

    private static string Clean(string s) => s.Trim().Trim('*', '_', '`').Trim();

    [GeneratedRegex(@"^\s*[-*+]\s+(.+)$")]
    private static partial Regex ListItem();

    // "**Term**: note", "Term — note", "Term - note", "Term – note"
    [GeneratedRegex(@"(?<=\S)\s*:\s+|\s+[—–-]\s+")]
    private static partial Regex Separator();

    [GeneratedRegex(@"^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$")]
    private static partial Regex SeparatorRow();
}

/// <summary>The UI languages by code, English and own name, for matching a Translate target to a column and for the
/// <c>lang</c> of a translated note.</summary>
public static class Languages
{
    private static readonly (string Code, string English, string Native)[] Known =
    [
        ("bg", "Bulgarian", "Български"), ("de", "German", "Deutsch"), ("en", "English", "English"),
        ("es", "Spanish", "Español"), ("fr", "French", "Français"), ("it", "Italian", "Italiano"),
        ("ja", "Japanese", "日本語"), ("ko", "Korean", "한국어"), ("pt", "Portuguese", "Português"),
        ("sw", "Swahili", "Kiswahili"), ("uk", "Ukrainian", "Українська"), ("zh", "Chinese", "中文"),
    ];

    /// <summary>The names a target goes by: itself, and for a known language its code and both names.</summary>
    public static HashSet<string> Names(string target)
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { target.Trim() };
        foreach (var (code, english, native) in Known)
        {
            if (names.Contains(code) || names.Contains(english) || names.Contains(native))
            {
                names.UnionWith([code, english, native]);
            }
        }

        return names;
    }

    /// <summary>The code of a known language named by <paramref name="target"/>, or null.</summary>
    public static string? Code(string target) =>
        Known.FirstOrDefault(l => Names(target).Contains(l.Code)).Code;
}
