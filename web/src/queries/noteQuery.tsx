// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryNote } from "eidolon-core/query/note";
import { Properties } from "eidolon-core/query/properties";
import { Query, type QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ChartSettings } from "../note/blocks/chartSettings";
import { usePrinting } from "../print/printing";
import BaseBlock from "./BaseBlock";
import { blockYaml } from "./edit/baseYaml";
import { queryCommand } from "./command";
import ParamForm from "./ParamForm";
import { callArgs } from "./params";
import { useQueryArgs } from "./useQueryArgs";

/** What the app needs of a note as a query: whether it says it is one (`type: query`), and its parameters. */
export interface QueryShape {
  isQuery: boolean;
  params: readonly QueryParam[];
}

/**
 * A note read as a query by the engine itself, so the form takes exactly the parameters a run takes. A note whose
 * `params:` can't be read has none here: its blocks run and fail with the engine's own message.
 */
export function readQuery(path: string, content: string): QueryShape {
  // Each note opened asks several times (its view, its pane, its blocks), and a base block of up to 1 MiB is read on the
  // page's own thread: the last few texts read are kept, by path and the exact text.
  const kept = readQueries.get(content);
  if (kept?.path === path) return kept.shape;
  const shape = readQueryNow(path, content);
  readQueries.delete(content);
  readQueries.set(content, { path, shape });
  if (readQueries.size > 4) readQueries.delete(readQueries.keys().next().value!);
  return shape;
}

const readQueries = new Map<string, { path: string; shape: QueryShape }>();

function readQueryNow(path: string, content: string): QueryShape {
  const note = new QueryNote(path, content, Properties.read(content));
  const isQuery = Query.isQuery(note);
  try {
    return { isQuery, params: Query.read(note).params };
  } catch {
    return { isQuery, params: [] };
  }
}

/** A note's own properties, which an embedded query's parameters bind to by name (E2). */
export const ownProperties = (content: string): ReadonlyMap<string, Value> => Properties.read(content).values;

interface NoteQueryState {
  path: string;
  content: string;
  shape: QueryShape;
  own: ReadonlyMap<string, Value>;
  form: ReturnType<typeof useQueryArgs>;
  /** Where the note's body starts in its text: a block's offsets are the body's. */
  bodyStart: number;
  onWriteAt?(offset: number): void;
  onJump?(name: string): void;
  onAdd?(name: string): void;
  /** Opens the "Edit query" dialog on the note's base block `index` (C6). */
  onEditQuery?(index: number): void;
  /** Writes the chart of view `view` of base block `block` (ADR 0063); resolves to why it couldn't, or null. */
  onSaveChart?(block: number, view: number, chart: ChartSettings | null): Promise<string | null>;
}

const NoteQueryContext = createContext<NoteQueryState | null>(null);
export const useNoteQuery = () => useContext(NoteQueryContext);

/**
 * The note shown, as its base blocks and embedded queries need it (5.2, 5.3): its query shape and form, one form driving
 * every block of the note (G2); its own properties for embeds. Only the left pane's (or the only) note keeps its
 * arguments in the address (`inUrl`), which holds one note's.
 */
export function NoteQuery(props: {
  path: string;
  content: string;
  /** The body as shown: its end is the note's end, so its start in `content` follows. */
  body: string;
  inUrl: boolean;
  onWriteAt?(offset: number): void;
  onJump?(name: string): void;
  onAdd?(name: string): void;
  onEditQuery?(index: number): void;
  onSaveChart?(block: number, view: number, chart: ChartSettings | null): Promise<string | null>;
  children: ReactNode;
}) {
  const shape = useMemo(() => readQuery(props.path, props.content), [props.path, props.content]);
  const own = useMemo(() => ownProperties(props.content), [props.content]);
  const form = useQueryArgs(shape.isQuery ? shape.params : [], { inUrl: props.inUrl && shape.isQuery });
  const bodyStart = props.content.endsWith(props.body) ? props.content.length - props.body.length : 0;
  const value: NoteQueryState = { path: props.path, content: props.content, shape, own, form, bodyStart, onWriteAt: props.onWriteAt, onJump: props.onJump, onAdd: props.onAdd, onEditQuery: props.onEditQuery, onSaveChart: props.onSaveChart };
  return <NoteQueryContext.Provider value={value}>{props.children}</NoteQueryContext.Provider>;
}

/** Whether the element has come into view (or there is no observer to say): a block runs only then (E8). */
function useSeen<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (seen || !ref.current) return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "200px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [seen]);
  return { ref, seen };
}

/**
 * A ```base block of the note shown, in Read mode (5.1, E6): the block with `this` the note itself, run once it
 * scrolls into view (E8). In a query note, the first block has the form above it (G2), and every block runs with its
 * arguments; Copy as command copies the agents' call (G8).
 */
export function NoteBaseBlock({ index, offset }: { index: number; offset: number | null }) {
  const { t } = useTranslation();
  const nq = useNoteQuery()!;
  const { ref, seen: inView } = useSeen<HTMLDivElement>();
  // A print draws every block, in view or not.
  const seen = usePrinting((s) => inView || s.printing);
  const { shape, form } = nq;
  const args = callArgs(form.args);
  const yaml = useMemo(() => blockYaml(nq.content, index), [nq.content, index]);
  // A position is the engine's, in the block's YAML: it starts on the line after the fence.
  const writeAt = (position: number | null) => {
    if (offset === null) return;
    const yaml = nq.content.indexOf("\n", nq.bodyStart + offset) + 1;
    nq.onWriteAt?.(yaml + (position ?? 0));
  };
  return (
    <div ref={ref} data-base-block={index}>
      {index === 0 && shape.isQuery && shape.params.length > 0 && (
        <>
          <ParamForm params={shape.params} values={form.values} errors={form.errors} highlight={form.highlight} onChange={form.onChange} onLeave={form.onLeave} />
          {form.ignored.length > 0 && <p className="-mt-1 mb-2 text-[0.8125rem] text-muted">{t("queries.note.ignored", { names: form.ignored.join(", ") })}</p>}
        </>
      )}
      {seen ? (
        <BaseBlock
          request={{ path: nq.path, block: index, args }}
          blocked={shape.isQuery ? form.blocked : null}
          command={shape.isQuery ? queryCommand(nq.path, args) : undefined}
          growBy={shape.isQuery ? 200 : undefined}
          onShowCode={nq.onWriteAt ? writeAt : undefined}
          onGoTo={nq.onWriteAt ? writeAt : undefined}
          onEditQuery={nq.onEditQuery ? () => nq.onEditQuery!(index) : undefined}
          yaml={yaml}
          onSaveChart={nq.onSaveChart ? (view, chart) => nq.onSaveChart!(index, view, chart) : undefined}
        />
      ) : (
        <div className="my-3 h-24 rounded-[10px] border border-line bg-surface" aria-hidden data-print-pending="" />
      )}
    </div>
  );
}
