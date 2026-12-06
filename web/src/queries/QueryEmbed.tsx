// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { CornerDownRight, Table } from "lucide-react";
import { Fragment } from "react";
import { Link } from "react-router-dom";
import { titleOf } from "../api/paths";
import { useNoteHref } from "../shell/openInPane";
import { useInWindow } from "../windows/context";
import BaseBlock from "./BaseBlock";
import { blockYaml } from "./edit/baseYaml";
import { embedArgs, type EmbedProblem } from "./embedArgs";
import { callArgs } from "./params";

const NEEDS: Record<QueryParam["type"], string> = {
  text: "a text",
  multitext: "texts",
  number: "a number",
  checkbox: "true or false",
  date: "a date",
  datetime: "a date and time",
};

const Code = ({ children }: { children: string }) => <code className="rounded-[4px] bg-surface-2 px-1.5 py-0.5 font-mono text-[0.8125rem] text-text">{children}</code>;

/** What the card says instead of the block, and its one way out (E3, E4). */
function Problem({ problem, onAdd, onJump }: { problem: EmbedProblem; onAdd?(name: string): void; onJump?(name: string): void }) {
  const p = problem.param;
  const [text, action, run] =
    problem.kind === "missing"
      ? [<>Needs <Code>{p}</Code>: add it to this note’s properties.</>, `Add ${p}`, onAdd]
      : problem.kind === "empty"
        ? [<>Needs <Code>{p}</Code>: fill it in, in this note’s properties.</>, `Go to ${p}`, onJump]
        : [
            <>
              <Code>{p}</Code> is ‘{problem.value}’ here, from this note’s own properties;{" "}
              {problem.allowed.length > 0 ? `the query allows ${problem.allowed.join(", ")}.` : `the query needs ${NEEDS[problem.type]}.`}
            </>,
            `Edit ${p}`,
            onJump,
          ];
  return (
    <div className="mx-3.5 mt-1 mb-3 flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-[8px] border border-line bg-bg px-3.5 py-3">
      <p className="min-w-60 flex-1 text-sm leading-relaxed text-text-body">{text}</p>
      {run && (
        <button type="button" onClick={() => run(p)} className="min-h-9 rounded-[6px] bg-accent px-3.5 text-sm font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-accent">
          {action}
        </button>
      )}
    </div>
  );
}

/**
 * An embedded query (5.3, E1): the results only, in the app's embed card, with "↳ Name" as its link and the argument
 * line under it (E2), each value with its source; a value from this note jumps to its property. A pinned view
 * (`![[Query#View]]`) shows only that one (E5). A missing or wrong argument shows what to do instead of the block.
 */
export default function QueryEmbed(props: {
  path: string;
  view: string | null;
  params: readonly QueryParam[];
  /** The embedding note's own properties, which the parameters bind to by name. */
  own: ReadonlyMap<string, Value>;
  /** Shows that property in the note's properties box (E2, E4). */
  onJump?(name: string): void;
  /** Adds the property, empty and focused, through Add frontmatter where the note has none (E3). */
  onAdd?(name: string): void;
  /** The query note's text, whose first base block's views keep their charts (ADR 0063). */
  content?: string;
}) {
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  const { line, args, problem } = embedArgs(props.params, props.own);
  const title = props.view ? `${titleOf(props.path)} › ${props.view}` : titleOf(props.path);
  return (
    <section aria-label={`Embedded query: ${title}`} className="k-embed my-3 rounded-[10px] border border-line border-l-[3px] border-l-accent/60 bg-surface pt-1">
      <Link
        to={noteHref(props.path)}
        replace={inWindow}
        data-note-path={props.path}
        className="mx-2.5 flex min-h-11 items-center gap-1.5 rounded-[6px] px-1 font-mono text-[0.75rem] text-accent-text focus-visible:outline-2 focus-visible:outline-accent"
      >
        <CornerDownRight size={14} aria-hidden className="flex-none" />
        <span className="truncate">{title}</span>
        <span className="sr-only">(open the query)</span>
      </Link>
      {line.length > 0 && (
        <p aria-label="Arguments" className="mx-3.5 mb-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 text-[0.78125rem] text-muted">
          {line.map((a, i) => (
            <Fragment key={a.name}>
              {i > 0 && <span aria-hidden className="px-0.5 text-dim">·</span>}
              {a.source === "this note" && props.onJump ? (
                <button type="button" onClick={() => props.onJump!(a.name)} title="Edit in this note’s properties" className="inline-flex items-baseline gap-1.5 rounded-[4px] focus-visible:outline-2 focus-visible:outline-accent">
                  <code className="font-mono text-text-body">{a.name}</code>
                  <span className={a.value === "" ? "text-dim italic" : "text-text"}>{a.value === "" ? "empty" : a.value}</span>
                  <span className="underline decoration-dim underline-offset-[3px]">this note</span>
                </button>
              ) : (
                <span className="inline-flex items-baseline gap-1.5">
                  <code className="font-mono text-text-body">{a.name}</code>
                  <span className="text-text">{a.value}</span>
                  <span>{a.source}</span>
                </span>
              )}
            </Fragment>
          ))}
        </p>
      )}
      {problem ? (
        <Problem problem={problem} onAdd={props.onAdd} onJump={props.onJump} />
      ) : (
        <div className="border-t border-line">
          <BaseBlock bare pinned={props.view !== null} request={{ path: props.path, ...(props.view ? { view: props.view } : {}), args: callArgs(args) }} yaml={props.content === undefined ? undefined : blockYaml(props.content, 0)} />
        </div>
      )}
    </section>
  );
}

/** A query inside an embedded note, one level down (E7): a compact card to open it, not a bare wikilink. */
export function QueryCard({ path }: { path: string }) {
  const noteHref = useNoteHref();
  const inWindow = useInWindow();
  return (
    <Link
      to={noteHref(path)}
      replace={inWindow}
      data-note-path={path}
      className="my-2 inline-flex min-h-11 items-center gap-2.5 rounded-[8px] border border-line bg-surface-2 px-3 focus-visible:outline-2 focus-visible:outline-accent"
    >
      <Table size={16} aria-hidden className="text-accent" />
      <span className="font-medium text-text">{titleOf(path)}</span>
      <span className="text-[0.8125rem] text-muted">query</span>
      <span className="text-[0.8125rem] font-medium text-accent-text">Open</span>
    </Link>
  );
}
