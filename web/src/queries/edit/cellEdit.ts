// SPDX-License-Identifier: AGPL-3.0-or-later
// Editing a value from the table (spec 5.6): a cell is a properties field that happens to sit in a table. What it
// edits, what it accepts, the note's text with the one value changed (surgically, C8), and whether the note changed
// since the table ran (V6).
import { Properties } from "eidolon-core/query/properties";
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import { toCell, type Cell as CoreCell } from "eidolon-core/query/run";
import type { Cell } from "../contract";
import { titleOf } from "../../api/paths";
import { cellText } from "../format";
import { editFrontmatter, setIn, type YamlValue } from "./baseYaml";

/** The property a column is, as `order` names it: `status`, `note.status`, `note["start date"]`; null for anything else. */
export function propertyOfColumn(column: string): string | null {
  const indexed = /^note\["((?:[^"\\]|\\.)*)"\]$/.exec(column);
  if (indexed) return indexed[1]!.replace(/\\(.)/g, "$1");
  const name = column.startsWith("note.") ? column.slice(5) : column;
  if (name.startsWith("file.") || name.startsWith("formula.") || name.startsWith("this.") || name === "") return null;
  return /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) || !column.includes(".") ? name : null;
}

/** How a value is edited: the type it is, or the vault declares for an empty one. */
export type EditorKind = "text" | "number" | "date" | "datetime" | "checkbox" | "list";

export function editorKind(cell: Cell, declared: PropertyType | null): EditorKind {
  switch (cell.t) {
    case "number": return "number";
    case "checkbox": return "checkbox";
    case "date": return cell.time ? "datetime" : "date";
    case "list": return "list";
    case "null":
      return declared === "multitext" ? "list" : declared === "number" || declared === "checkbox" || declared === "date" || declared === "datetime" ? declared : "text";
    default: return "text";
  }
}

/** The value as the field shows it for editing: raw, not the reader's format (an ISO date, a plain number). */
export function fieldText(cell: Cell): string {
  switch (cell.t) {
    case "number": return typeof cell.v === "number" ? String(cell.v) : "";
    case "date": return cell.time ? cell.v.slice(0, 16) : cell.v.slice(0, 10);
    case "list": return cell.v.map((c) => fieldText(c)).join(", ");
    case "link": return `[[${titleOf(cell.path)}${cell.display ? `|${cell.display}` : ""}]]`;
    case "null": return "";
    default: return cellText(cell);
  }
}

/** What a field's text writes, or the sentence that says why it can't. An empty field writes an empty value. */
export function valueOf(kind: EditorKind, text: string): { value: YamlValue } | { refused: string } {
  const t = text.trim();
  if (t === "") return { value: kind === "list" ? [] : null };
  switch (kind) {
    case "number": {
      const n = Number(t);
      return /^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(t) && Number.isFinite(n) ? { value: n } : { refused: "Write a number, like 12 or 4.5." };
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(t) ? { value: t } : { refused: "Pick a date." };
    case "datetime":
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(t) ? { value: t } : { refused: "Pick a date and a time." };
    case "list":
      return { value: t.split(",").map((s) => s.trim()).filter((s) => s !== "") };
    case "checkbox":
      return { value: t === "true" };
    default:
      return { value: text };
  }
}

/** The note with one property set; throws `BaseYamlError` where the frontmatter can't be written surgically. */
export function withValue(content: string, property: string, value: YamlValue): string {
  return editFrontmatter(content, (yaml) => setIn(yaml, [property], value));
}

/** The property's value in the note's text now, as a cell reads it (the vault's types applied), for V6's comparison. */
export function currentCell(content: string, property: string, types: ReadonlyMap<string, PropertyType>): Cell {
  const value = Properties.read(content, types).values.get(property);
  return value === undefined ? { t: "null" } : asShown(toCell(value, () => true));
}

/** The core's cell as the table's contract has it (the run's JSON shape). */
function asShown(cell: CoreCell): Cell {
  switch (cell.t) {
    case "list": return { t: "list", v: cell.v.map(asShown) };
    case "object": return { t: "object", v: cell.v.map(([k, c]) => [k, asShown(c)]) };
    case "duration": return { t: "duration", ms: cell.ms };
    default: return cell;
  }
}

/** Whether the note's value is still the one the table showed: compared as the reader sees them. */
export const sameAsShown = (shown: Cell, now: Cell) => cellText(shown) === cellText(now);
