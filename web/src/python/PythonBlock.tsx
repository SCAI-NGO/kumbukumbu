// SPDX-License-Identifier: AGPL-3.0-or-later
// A ```python block of the note shown, in Read mode (preview spec §3.1): the bar, the code, and the output of its runs.
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { timeText } from "../components/Sheet";
import { handoffable, openHandoff } from "../handoff/store";
import { useDeviceState } from "../queries/deviceState";
import { useNoteQuery } from "../queries/noteQuery";
import { frontmatterOf } from "./bridge";
import { linesText } from "./OutputOnlyCode";
import { PythonBar, Unavailable, useUnavailable, type BarControl, type Phase, type RunEnd } from "./PythonBar";
import type { RunAbout } from "./keepOutput";
import { codeHash, type Source } from "./provenance";
import { PythonOutput, useOutput, type OutputItem } from "./PythonOutput";
import type { Table } from "../note/blocks/tableModel";
import { ParamControls } from "./ParamControls";
import { paramsOf, withParam, type Param, type Value } from "./params";
import { paramChanged, ranAgain, registerBlock, registerCode } from "./runAll";
import type { RunMessage } from "./session";

type Highlight = (typeof import("./highlight"))["highlightPython"];
// The highlighter (Lezer's python parser) loads with the first python block shown, not with the app; until then, and
// should it not load, the code is plain.
let highlighter: Highlight | null = null;
let loading: Promise<void> | null = null;

/** The code as spans with Lezer's tok-* classes, React elements from the parser's pieces: no HTML from a string. */
function useHighlighted(code: string): ReactNode {
  const [highlight, setHighlight] = useState(() => highlighter);
  useEffect(() => {
    if (highlight) return;
    let gone = false;
    loading ??= import("./highlight").then(
      (m) => void (highlighter = m.highlightPython),
      () => {},
    );
    void loading.then(() => !gone && setHighlight(() => highlighter));
    return () => {
      gone = true;
    };
  }, [highlight]);
  return useMemo(() => (highlight ? highlight(code).map((p, i) => (p.classes ? <span key={i} className={p.classes}>{p.text}</span> : p.text)) : code), [highlight, code]);
}

const codeClass = "overflow-x-auto bg-surface px-3.5 py-3 font-mono text-[0.78125rem] leading-[1.6] text-text-body";

/** The last lines of a traceback for the agent's task (kept output and runs spec §6): 8 lines, each cut at 200 characters. */
export const tracebackTail = (traceback: string) =>
  traceback
    .trimEnd()
    .split("\n")
    .slice(-8)
    .map((line) => ([...line].length > 200 ? `${[...line].slice(0, 200).join("")}…` : line))
    .join("\n");

/**
 * Moves focus to the Run button of the python block after `section` in the same view, where there is one (kept output
 * and runs spec §7); the last block keeps it.
 */
function focusNext(section: HTMLElement) {
  const view = section.closest("[data-note-view]") ?? section.ownerDocument;
  const all = [...view.querySelectorAll<HTMLElement>("section[data-python-block]")];
  all[all.indexOf(section) + 1]?.querySelector<HTMLButtonElement>("button")?.focus();
}
/**
 * `number` is the block's among the note's python blocks (1 the first), `end` its end in the note's body: where Keep
 * output writes (spec §5.3), with `onKeep`, offered only with `canWrite`. `kept`: the note holds a kept output right
 * below, which the view joins to the block (Python read mode spec §3).
 *
 * The code is folded until the reader opens it (Python read mode spec §2): one line with its length, the bar and the
 * output stay. Open or folded is kept per block on this device, as a query's groups are, so it writes nothing.
 * `outputOnly` (` ```python output `, ADR 0106): the fold line says so, and print leaves the code out even when open.
 *
 * With focus inside the block, Shift+Enter runs it and moves on to the next block, Ctrl/⌘+Enter runs it in place
 * (kept output and runs spec §7). A failed run offers Hand to agent… with the block and its traceback (spec §6).
 *
 * Its Colab form parameters (ADR 0141) are controls in its bar. A changed value is written into the code through
 * `onParam` (line `line` changed from `was` to `now`, one version), the block runs with it, and later blocks that read
 * it are out of date. Without `canWrite` the value runs in the reader's browser only, and says "Not saved".
 */
export default function PythonBlock({
  code,
  notePath,
  number,
  canWrite,
  kept: keptBelow = false,
  outputOnly = false,
  onKeep,
  onInsert,
  onParam,
}: {
  code: string;
  notePath: string;
  number: number;
  /** Where the block begins in the note's body, its fence included: where a parameter is written. */
  start?: number;
  end: number;
  canWrite: boolean;
  kept?: boolean;
  outputOnly?: boolean;
  /** Keeps the output of the run that ended at `ran`, `about` what made it, in the note; says in a sentence how it came out. */
  onKeep?(items: OutputItem[], ran: Date | undefined, about: RunAbout): Promise<string | void> | void;
  /** Writes a table of the output right below the block (ADR 0113); says in a sentence how it came out. */
  onInsert?(table: Table): Promise<string>;
  /** Writes line `line` of the block as `now` where it reads `was`; says in a sentence what went wrong, "" when it was written. */
  onParam?(line: number, was: string, now: string): Promise<string>;
}) {
  const { t } = useTranslation();
  const unavailable = useUnavailable();
  const output = useOutput();
  const nq = useNoteQuery();
  const [open, setOpen] = useDeviceState<boolean>(`python:${notePath}#${number}`, false);
  const codeId = useId();
  const bar = useRef<BarControl>(null);
  // Run all (spec §4) runs the block through its bar, while it has one.
  useEffect(() => {
    if (unavailable !== null) return;
    return registerBlock(notePath, number, () => bar.current?.run() ?? Promise.resolve<RunEnd>("busy"));
  }, [unavailable, notePath, number]);
  // Keep output and Clear wait for the run to end: a half-made output is neither kept nor cleared under it.
  const [phase, setPhase] = useState<Phase>("idle");
  // When the last run ended: shown by its output, and written with it by Keep output.
  const [ran, setRan] = useState<Date | undefined>(undefined);
  const previous = useRef<Phase>("idle");
  const onPhase = (next: Phase) => {
    if (next === "idle" && previous.current !== "idle") setRan(new Date());
    previous.current = next;
    setPhase(next);
  };
  const [kept, setKept] = useState<{ said: string; busy: boolean } | null>(null);
  // What the last run read, which Keep output writes into its marker (ADR 0105); the code it ran, as its hash.
  const sources = useRef<Source[]>([]);
  const ranCode = useRef(code);
  const take = (m: Exclude<RunMessage, { kind: "started" | "package" }>) => {
    if ("kind" in m && m.kind === "sources") sources.current = m.sources;
    else output.take(m);
  };
  // The keep whose answer counts: a Clear or a new run ends it, and its late answer is dropped.
  const keeping = useRef(0);
  const clear = () => {
    keeping.current++;
    output.clear();
    setKept(null);
  };
  const started = (ran: string) => {
    clear();
    sources.current = [];
    ranCode.current = ran;
    ranAgain(notePath, number);
  };

  // Parameters: the values changed here and not (yet) in the note's code, which the block runs with.
  const params = useMemo(() => paramsOf(code), [code]);
  const [changed, setChanged] = useState<Record<string, Value>>({});
  const writes = canWrite && onParam !== undefined;
  // A written value is the code's own once the note has it: nothing is held for it any more.
  useEffect(() => {
    if (writes) setChanged({});
  }, [code, writes]);
  const running = useMemo(() => params.reduce((c, p) => (p.name in changed ? withParam(c, p, changed[p.name]!) : c), code), [params, changed, code]);
  useEffect(() => registerCode(notePath, number, running), [notePath, number, running]);
  const [paramSaid, setParamSaid] = useState<string | undefined>(undefined);
  // Writes go one after the other, each on the version the one before left.
  const writing = useRef<Promise<unknown>>(Promise.resolve());
  const commitParam = (param: Param, value: Value) => {
    const next = { ...changed, [param.name]: value };
    setChanged(next);
    const nextCode = params.reduce((c, p) => (p.name in next ? withParam(c, p, next[p.name]!) : c), code);
    paramChanged(notePath, number, param.name);
    if (writes) {
      // The line as the write before this one left it.
      const was = running.split("\n")[param.line] ?? "";
      const now = nextCode.split("\n")[param.line] ?? "";
      writing.current = writing.current.then(async () => {
        const said = await onParam!(param.line, was, now);
        if (said) setParamSaid(said);
      });
    }
    void bar.current?.run(nextCode);
  };
  const keep = async () => {
    if (kept?.busy) return;
    const mine = ++keeping.current;
    setKept({ said: "", busy: true });
    let said: string;
    try {
      said = (await onKeep?.(output.items, ran, { code: codeHash(ranCode.current), with: __PYODIDE_STACK__, read: sources.current })) || "";
    } catch {
      said = t("python.block.keepFailed");
    }
    if (keeping.current === mine) setKept({ said, busy: false });
  };
  const highlighted = useHighlighted(code);
  const failure = output.items.find((i): i is Extract<OutputItem, { kind: "error" }> => i.kind === "error");
  const handOff = () => openHandoff(notePath, t("python.block.handoffTask", { number, tail: tracebackTail(failure?.traceback ?? "") }));
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Enter" || e.altKey || unavailable !== null) return;
    const next = e.shiftKey && !e.ctrlKey && !e.metaKey;
    const here = !e.shiftKey && (e.ctrlKey || e.metaKey);
    if (!next && !here) return;
    e.preventDefault();
    if (phase !== "idle") return;
    void bar.current?.run();
    if (next) focusNext(e.currentTarget);
  };
  const pre = (
    <pre id={codeId} hidden={!open} className={`${codeClass} ${outputOnly ? "print:hidden" : ""}`}>
      <code className="language-python">{highlighted}</code>
    </pre>
  );
  return (
    <section
      aria-label={t("python.block.label", { number })}
      data-python-block={number}
      onKeyDown={onKeyDown}
      className={`overflow-hidden border border-line bg-surface ${keptBelow ? "mt-3 rounded-t-[10px]" : "my-3 rounded-[10px]"}`}
    >
      {unavailable === null ? (
        <PythonBar control={bar} code={running} notePath={notePath} frontmatter={() => frontmatterOf(nq?.content ?? "")} onRun={started} onMessage={take} onPhase={onPhase} said={paramSaid ?? kept?.said} />
      ) : (
        unavailable && <Unavailable reason={unavailable} />
      )}
      {params.length > 0 && unavailable === null && <ParamControls params={params} values={changed} notSaved={!writes} onCommit={commitParam} />}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={codeId}
        onClick={() => setOpen(!open)}
        className={`flex min-h-9 w-full items-center gap-1.5 px-2.5 text-left text-[0.8125rem] text-muted hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${open ? "border-b border-line" : ""} ${outputOnly ? "print:hidden" : ""}`}
      >
        <ChevronRight size={15} aria-hidden className={`flex-none transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <span className="font-medium text-text-body">{t("python.block.code")}</span>
        <span>{linesText(code)}</span>
        {outputOnly && <span>· {t("python.block.outputOnly")}</span>}
      </button>
      {pre}
      {output.items.length > 0 && (
        <div className="border-t border-line">
          <PythonOutput items={output.items} actions={{ notePath, ...(canWrite && onInsert ? { onInsert } : {}) }} />
          {phase === "idle" && (
            <div className="flex flex-wrap gap-2 px-2 pb-2">
              {canWrite && (
                <button
                  type="button"
                  aria-disabled={kept?.busy || undefined}
                  onClick={() => void keep()}
                  className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2.5 text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {t("python.block.keep")}
                </button>
              )}
              {failure && canWrite && handoffable(notePath) && (
                <button
                  type="button"
                  onClick={handOff}
                  className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2.5 text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {t("commands.note.handoff")}
                </button>
              )}
              <button type="button" onClick={clear} className="min-h-8 rounded-[6px] px-2.5 text-sm text-text-body focus-visible:outline-2 focus-visible:outline-accent">
                {t("python.block.clear")}
              </button>
              {ran && <p className="self-center px-1 text-[0.8125rem] text-muted">{t("python.block.ran", { time: timeText(ran.toISOString()) })}</p>}
              {kept?.said && <p className="self-center px-1 text-[0.8125rem] text-muted">{kept.said}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
