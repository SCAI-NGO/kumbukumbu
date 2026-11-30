// SPDX-License-Identifier: AGPL-3.0-or-later
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Kumbu.Core.Queries;

/// <summary>One run of one view as the app receives it, from this engine through the API or from the Eidolon core's
/// in a tab: one shape whichever engine answered (ADR 0053), each cell carrying its type (queries UI plan §1). Its JSON,
/// with <see cref="JsonSerializerDefaults.Web"/>, is the same as the core's <c>QueryRun</c>; the conformance case
/// <c>bases/a-run-as-the-app-receives-it.yaml</c> holds both to it.</summary>
/// <param name="Total">The rows after the filters, before any cut (queries UI spec X2).</param>
/// <param name="Limit">The view's own <c>limit</c> as written, null without one.</param>
/// <param name="Groups">Null without <c>groupBy</c>.</param>
/// <param name="AsOf">Only from a tab whose copy is behind; never from the server.</param>
public sealed record QueryRun(
    string View,
    IReadOnlyList<string> Views,
    IReadOnlyList<string> Columns,
    int Total,
    int? Limit,
    IReadOnlyList<RunRow> Rows,
    IReadOnlyList<RunGroup>? Groups,
    IReadOnlyList<RunSummary> Summaries,
    IReadOnlyList<RunWarning> Warnings,
    RunMeaning? Meaning,
    string? AsOf)
{
    /// <summary>A result as the app receives it. <paramref name="views"/>: every view of the query;
    /// <paramref name="exists"/>: whether a path is a file of the vault, for a link.</summary>
    public static QueryRun From(QueryResult result, IReadOnlyList<string> views, Func<string, bool> exists) => new(
        result.View,
        // A base without views runs its one table, which has no name in the YAML to list.
        views.Count == 0 ? [result.View] : views,
        result.Columns,
        result.Total,
        result.Limit,
        // The rows come by group, so each group's count of them in turn says which group a row is in.
        result.Rows.Select((r, i) => new RunRow(r.Note.Path, r.Note.IsNote, r.Cells.Select(c => Cell.Of(c, exists)).ToList(), GroupOf(result, i), null)).ToList(),
        result.Groups?.Select(g => new RunGroup(g.Property, Cell.Of(g.Value, exists), g.Count, g.Summaries.Select(x => Summary(x, exists)).ToList())).ToList(),
        (result.Summaries ?? []).Select(x => Summary(x, exists)).ToList(),
        result.Warnings.Select(w => new RunWarning(w.Code, w.Message, result.View, w.Expression, w.Position, null, null)).ToList(),
        null,
        null);

    private static RunSummary Summary(QuerySummary x, Func<string, bool> exists) => new(x.Column, x.Fn, Cell.Of(x.Value, exists), x.Skipped);

    private static int? GroupOf(QueryResult result, int row)
    {
        if (result.Groups is null) return null;
        for (var g = 0; g < result.Groups.Count; g++)
        {
            if (row < result.Groups[g].Count) return g;
            row -= result.Groups[g].Count;
        }

        return null;
    }
}

/// <param name="Editable">Per column, whether this reader may change the cell; null where no host has said.</param>
public sealed record RunRow(string Path, bool IsNote, IReadOnlyList<Cell> Cells, int? Group, IReadOnlyList<bool>? Editable);

public sealed record RunGroup(string Property, Cell Value, int Count, IReadOnlyList<RunSummary> Summaries);

/// <param name="Skipped">The values left out that were neither empty nor taken.</param>
public sealed record RunSummary(string Column, string Fn, Cell Value, int Skipped);

/// <param name="Notes">For type-mismatch: the first notes and their values.</param>
public sealed record RunWarning(string Code, string Message, string? View, string? Expression, int? Position, IReadOnlyList<RunWarningNote>? Notes, int? NoteCount);

public sealed record RunWarningNote(string Path, string Value);

public sealed record RunMeaning(string Property, string Text, double? Min, string As, int NotUnderstood);

/// <summary>A failure of the whole call, with its code.</summary>
public sealed record RunFailure(string Code, string Message, int? Position, string? Param);

/// <summary>A value as a cell of a run: written as <c>{"t": kind, …}</c>, as the Eidolon core's <c>Cell</c> is.</summary>
[JsonConverter(typeof(CellConverter))]
public abstract record Cell
{
    /// <summary>A value as a cell; <paramref name="exists"/> says whether a path is a file of the vault, for a link.</summary>
    public static Cell Of(Value value, Func<string, bool> exists) => value switch
    {
        NullValue => new NullCell(),
        TextValue t => new TextCell(t.Text),
        NumberValue n => new NumberCell(n.Number),
        BooleanValue b => new CheckboxCell(b.Boolean),
        DateValue d => new DateCell(d.HasTime ? d.Moment.ToString("yyyy-MM-ddTHH:mm:ss.FFFFFFF", CultureInfo.InvariantCulture) : d.Moment.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), d.HasTime),
        DurationValue d => new DurationCell(d.Months, d.Days, d.Milliseconds),
        ListValue l => new ListCell(l.Items.Select(i => Of(i, exists)).ToList()),
        ObjectValue o => new ObjectCell(o.Values.Select(e => (e.Key, Of(e.Value, exists))).ToList()),
        LinkValue l => new LinkCell(l.Path, l.Display, exists(l.Path)),
        FileValue f => new FileCell(f.Note.Path),
        NoteRefValue r => new FileCell(r.Note.Path),
        RegexValue r => new RegexCell(r.Written),
        ErrorValue e => new ErrorCell(e.Message),
        _ => throw new ArgumentException($"No cell for a {value.GetType().Name}.", nameof(value)),
    };
}

public sealed record NullCell : Cell;
public sealed record TextCell(string V) : Cell;
/// <summary>NaN and the infinities are written as JavaScript writes them, as texts: JSON has no number for them.</summary>
public sealed record NumberCell(double V) : Cell;
public sealed record CheckboxCell(bool V) : Cell;
/// <summary><c>yyyy-MM-dd</c> without a time, <c>yyyy-MM-ddTHH:mm:ss</c> (and up to 7 fractional digits when not zero) with one; no zone.</summary>
public sealed record DateCell(string V, bool Time) : Cell;
public sealed record DurationCell(double Months, double Days, double Ms) : Cell;
public sealed record ListCell(IReadOnlyList<Cell> V) : Cell;
/// <summary>Its entries in the order the object holds them, each written as <c>[key, cell]</c>.</summary>
public sealed record ObjectCell(IReadOnlyList<(string Key, Cell Value)> V) : Cell;
/// <param name="Resolved">Whether the path is a file of the vault.</param>
public sealed record LinkCell(string Path, string? Display, bool Resolved) : Cell;
public sealed record FileCell(string Path) : Cell;
public sealed record RegexCell(string V) : Cell;
public sealed record ErrorCell(string Message) : Cell;

/// <summary>Writes a cell as the Eidolon core's JSON: its kind under <c>t</c>, then its fields. The app only reads runs,
/// so reading one back isn't needed.</summary>
public sealed class CellConverter : JsonConverter<Cell>
{
    public override Cell Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        throw new NotSupportedException("A run's cells are written, never read.");

    public override void Write(Utf8JsonWriter writer, Cell value, JsonSerializerOptions options)
    {
        writer.WriteStartObject();
        switch (value)
        {
            case NullCell:
                writer.WriteString("t", "null");
                break;
            case TextCell c:
                writer.WriteString("t", "text");
                writer.WriteString("v", c.V);
                break;
            case NumberCell c:
                writer.WriteString("t", "number");
                if (double.IsFinite(c.V)) writer.WriteNumber("v", c.V);
                else writer.WriteString("v", double.IsNaN(c.V) ? "NaN" : c.V > 0 ? "Infinity" : "-Infinity");
                break;
            case CheckboxCell c:
                writer.WriteString("t", "checkbox");
                writer.WriteBoolean("v", c.V);
                break;
            case DateCell c:
                writer.WriteString("t", "date");
                writer.WriteString("v", c.V);
                writer.WriteBoolean("time", c.Time);
                break;
            case DurationCell c:
                writer.WriteString("t", "duration");
                writer.WriteNumber("months", c.Months);
                writer.WriteNumber("days", c.Days);
                writer.WriteNumber("ms", c.Ms);
                break;
            case ListCell c:
                writer.WriteString("t", "list");
                writer.WritePropertyName("v");
                writer.WriteStartArray();
                foreach (var item in c.V) Write(writer, item, options);
                writer.WriteEndArray();
                break;
            case ObjectCell c:
                writer.WriteString("t", "object");
                writer.WritePropertyName("v");
                writer.WriteStartArray();
                foreach (var (key, item) in c.V)
                {
                    writer.WriteStartArray();
                    writer.WriteStringValue(key);
                    Write(writer, item, options);
                    writer.WriteEndArray();
                }

                writer.WriteEndArray();
                break;
            case LinkCell c:
                writer.WriteString("t", "link");
                writer.WriteString("path", c.Path);
                writer.WriteString("display", c.Display);
                writer.WriteBoolean("resolved", c.Resolved);
                break;
            case FileCell c:
                writer.WriteString("t", "file");
                writer.WriteString("path", c.Path);
                break;
            case RegexCell c:
                writer.WriteString("t", "regex");
                writer.WriteString("v", c.V);
                break;
            case ErrorCell c:
                writer.WriteString("t", "error");
                writer.WriteString("message", c.Message);
                break;
            default:
                throw new ArgumentException($"No JSON for a {value.GetType().Name}.", nameof(value));
        }

        writer.WriteEndObject();
    }
}
