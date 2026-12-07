// SPDX-License-Identifier: AGPL-3.0-or-later
// A value edited from the table (spec 5.6): a properties field that happens to sit in a cell. It saves through the
// note's own save (V1), on the version it has just read, and asks first when the value changed since the table ran
// (V6). Inline here; the phone's sheet (V5) is the table's to open.
import { useQueryClient } from "@tanstack/react-query";
import type { PropertyType } from "eidolon-core/query/propertyTypes";
import type { TFunction } from "i18next";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { readNote, useSaveNote, type NoteView } from "../../api/notes";
import { titleOf, vaultOf } from "../../api/paths";
import { afterEntryWrite, editorSettled, UNSAVED } from "../../calendar/api";
import { CellView } from "../cells";
import type { Cell } from "../contract";
import { cellText } from "../format";
import { BaseYamlError, type YamlValue } from "./baseYaml";
import { currentCell, editorKind, fieldText, sameAsShown, valueOf, withValue, type EditorKind } from "./cellEdit";

const frameClass =
  "-mx-1 -my-0.5 block min-h-8 w-[calc(100%+0.5rem)] rounded-[6px] border border-line/60 px-1 py-0.5 text-left hover:border-line focus-visible:outline-2 focus-visible:outline-accent";
const fieldClass = "min-h-8 w-full rounded-[6px] border border-accent bg-surface px-1.5 font-[inherit] text-text focus-visible:outline-none aria-invalid:border-warning";
const choiceClass = "min-h-8 px-1.5 font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-accent";

const inputType: Record<Exclude<EditorKind, "checkbox">, string> = { text: "text", list: "text", number: "text", date: "date", datetime: "datetime-local" };

/** The change in words, for the conflict prompt: "ticked done", "set status to 'waiting'", "cleared owner". */
function changeWords(t: TFunction, property: string, value: YamlValue): string {
  if (typeof value === "boolean") return t(value ? "queries.cell.ticked" : "queries.cell.unticked", { property });
  if (value === null || (Array.isArray(value) && value.length === 0)) return t("queries.cell.cleared", { property });
  return t("queries.cell.set", { property, value: Array.isArray(value) ? value.join(", ") : String(value) });
}

/** Their change in the same words: "ticked done", "set its status to 'waiting'", "cleared its owner". */
function theirWords(t: TFunction, property: string, now: Cell): string {
  if (now.t === "checkbox") return t(now.v ? "queries.cell.ticked" : "queries.cell.unticked", { property });
  const text = cellText(now);
  return text === "" ? t("queries.cell.theirsCleared", { property }) : t("queries.cell.theirsSet", { property, value: text });
}

const hasLink = (cell: Cell): boolean => cell.t === "link" || (cell.t === "list" && cell.v.some(hasLink));

type Conflict = { now: Cell; value: YamlValue; content: string; version: string };

export default function EditableCell(props: { path: string; property: string; cell: Cell; declared: PropertyType | null; types: ReadonlyMap<string, PropertyType> }) {
  const { path, property, types } = props;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const save = useSaveNote(path);
  const id = useId();

  // What the cell shows: the table's value until this cell writes one or takes theirs; a new run brings its own.
  const [shown, setShown] = useState(props.cell);
  const [ran, setRan] = useState(props.cell);
  if (ran !== props.cell) {
    setRan(props.cell);
    setShown(props.cell);
  }

  const kind = editorKind(shown, props.declared);
  const [draft, setDraft] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [busy, setBusy] = useState(false);

  const opener = useRef<HTMLButtonElement & HTMLInputElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const keepMine = useRef<HTMLButtonElement>(null);
  const focusOpener = useRef(false);
  useEffect(() => {
    if (draft !== null) field.current?.focus();
  }, [draft !== null]);
  useEffect(() => {
    if (conflict) keepMine.current?.focus();
  }, [conflict]);
  useEffect(() => {
    if (focusOpener.current && draft === null && !conflict) {
      focusOpener.current = false;
      opener.current?.focus();
    }
  });

  const done = (cell: Cell) => {
    setShown(cell);
    setDraft(null);
    setConflict(null);
    focusOpener.current = true;
  };

  /** Writes the value on the given text and version; a conflict on the save asks as a changed note does. */
  async function write(value: YamlValue, content: string, version: string) {
    let next: string;
    try {
      next = withValue(content, property, value);
    } catch (err) {
      if (!(err instanceof BaseYamlError)) throw err;
      setSaid(t("queries.cell.cantChange", { property, reason: err.message }));
      return;
    }
    const result = await save.mutateAsync({ content: next, version });
    if ("conflict" in result) {
      setConflict({ now: currentCell(result.conflict.content, property, types), value, content: result.conflict.content, version: result.conflict.version });
      return;
    }
    void afterEntryWrite(queryClient, vaultOf(path), path);
    done(currentCell(result.saved.content, property, types));
  }

  /** Reads the note as it is now: the same value as shown is written at once, a changed one asks first (V6). */
  async function commit(value: YamlValue) {
    setSaid(null);
    setBusy(true);
    try {
      if (!(await editorSettled(path))) {
        setSaid(UNSAVED);
        return;
      }
      const latest: NoteView = await queryClient.fetchQuery({ queryKey: ["note", path], queryFn: () => readNote(path), staleTime: 0 });
      const now = currentCell(latest.content, property, types);
      if (!sameAsShown(shown, now)) setConflict({ now, value, content: latest.content, version: latest.version });
      else await write(value, latest.content, latest.version);
    } catch (err) {
      setSaid(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (draft === null) return;
    if (draft === fieldText(shown)) return done(shown);
    const read = valueOf(kind, draft);
    if ("refused" in read) return setRefused(read.refused);
    void commit(read.value);
  }

  const prompt = conflict && (
    <div role="alert" className="mt-1 rounded-[8px] border border-accent bg-surface-2 px-2 py-1 text-sm whitespace-normal text-text">
      {t("queries.cell.conflict", { title: titleOf(path), theirs: theirWords(t, property, conflict.now), mine: changeWords(t, property, conflict.value) })}
      <span className="ml-1 inline-flex">
        <button ref={keepMine} type="button" disabled={busy} className={choiceClass} onClick={() => void write(conflict.value, conflict.content, conflict.version).catch((err: unknown) => setSaid(errorText(err)))}>
          {t("queries.cell.keepMine")}
        </button>
        <button type="button" className={choiceClass} onClick={() => done(conflict.now)}>
          {t("queries.cell.takeTheirs")}
        </button>
      </span>
    </div>
  );
  const saidLine = said && (
    <p role="alert" className="mt-1 text-sm whitespace-normal text-warning">
      {said}
    </p>
  );

  if (kind === "checkbox") {
    const checked = conflict ? conflict.value === true : shown.t === "checkbox" && shown.v;
    return (
      <>
        <input
          ref={opener}
          type="checkbox"
          aria-label={property}
          checked={checked}
          disabled={busy || conflict !== null}
          onChange={(e) => void commit(e.target.checked)}
          className="size-4 accent-accent focus-visible:outline-2 focus-visible:outline-accent"
        />
        {prompt}
        {saidLine}
      </>
    );
  }

  if (draft === null) {
    const text = cellText(shown);
    return (
      <>
        <button
          ref={opener}
          type="button"
          aria-label={t("queries.cell.edit", { property, value: text === "" ? t("queries.cell.empty") : text })}
          className={frameClass}
          onClick={() => {
            setSaid(null);
            setRefused(null);
            setDraft(fieldText(shown));
          }}
        >
          {/* A link can't sit inside a button: a linked value shows as its name here, and opens from its note. */}
          {hasLink(shown) ? text : <CellView cell={shown} />}
        </button>
        {saidLine}
      </>
    );
  }

  return (
    <>
      <input
        ref={field}
        type={inputType[kind]}
        aria-label={property}
        aria-invalid={refused !== null}
        aria-describedby={refused !== null ? `${id}-refused` : undefined}
        value={draft}
        readOnly={busy || conflict !== null}
        inputMode={kind === "number" ? "decimal" : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setRefused(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            done(shown);
          }
        }}
        className={fieldClass}
      />
      {refused !== null && (
        <p id={`${id}-refused`} className="mt-1 text-sm whitespace-normal text-warning">
          {refused}
        </p>
      )}
      {prompt}
      {saidLine}
    </>
  );
}
