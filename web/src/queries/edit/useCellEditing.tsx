// SPDX-License-Identifier: AGPL-3.0-or-later
// Which cells of a block's table are edited in place (spec 5.6, V2), and the field that edits them: plain properties of
// notes the reader may write. Not `file.*`, formulas, attachments as rows, error cells, or notes the reader may only
// read. A host that says per cell (`RunRow.editable`) has the last word.
import { foldCase } from "eidolon-core/links/text";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { mayChange, useLevel } from "../../api/notes";
import { vaultOf } from "../../api/paths";
import type { Cell, RunRow } from "../contract";
import { propertyOfColumn } from "./cellEdit";
import EditableCell from "./EditableCell";
import { declaredTypes, isBuiltIn, useVaultPropertiesPort } from "./vaultProperties";

const EDITABLE = new Set<Cell["t"]>(["null", "text", "number", "checkbox", "date", "list", "link"]);

/** The field for a cell, or null where it stays as it is; for the block's table. */
export type EditCell = (row: RunRow, column: string, index: number) => ReactNode | null;

const NOTHING: EditCell = () => null;

/** How a block edits its cells: by default not at all (a block outside the app, a test); the app provides `useCellEditing`. */
export const CellEditingContext = createContext<(queryPath: string) => EditCell>(() => NOTHING);
export const useBlockCellEditing = (queryPath: string) => useContext(CellEditingContext)(queryPath);

export function useCellEditing(queryPath: string): EditCell {
  const vault = vaultOf(queryPath);
  const level = useLevel(vault);
  const { properties } = useVaultPropertiesPort().use(vault);
  const types = useMemo(() => (properties ? declaredTypes(properties) : new Map()), [properties]);
  const byName = useMemo(() => new Map([...(properties?.values() ?? [])].map((p) => [foldCase(p.name), p])), [properties]);

  return (row, column, index) => {
    const cell = row.cells[index];
    const property = propertyOfColumn(column);
    if (!cell || property === null) return null;
    const host = row.editable?.[index];
    const editable = host ?? (row.isNote && EDITABLE.has(cell.t) && mayChange(level, row.path));
    if (!editable) return null;
    const declared = isBuiltIn(property) ? "multitext" : (byName.get(foldCase(property))?.declared ?? null);
    return <EditableCell key={`${row.path}:${property}`} path={row.path} property={property} cell={cell} declared={declared} types={types} />;
  };
}
