// SPDX-License-Identifier: AGPL-3.0-or-later
// A ```python block of the note shown, in Read mode (preview spec §3.1): the bar, the code, and the output of its runs.
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { timeText } from "../components/Sheet";
import { useDeviceState } from "../queries/deviceState";
import { useNoteQuery } from "../queries/noteQuery";
import { frontmatterOf } from "./bridge";
import { PythonBar, Unavailable, useUnavailable, type BarControl, type Phase, type RunEnd } from "./PythonBar";
import { PythonOutput, useOutput, type OutputItem } from "./PythonOutput";
import type { Table } from "../note/blocks/tableModel";
import { registerBlock } from "./runAll";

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

/** "12 lines": the code's length, said on its folded line. */
const linesText = (code: string) => {
  const n = code === "" ? 0 : code.split("\n").length;
  return `${n} line${n === 1 ? "" : "s"}`;
};

/**
 * `number` is the block's among the note's python blocks (1 the first), `end` its end in the note's body: where Keep
 * output writes (spec §5.3), with `onKeep`, offered only with `canWrite`. `kept`: the note holds a kept output right
 * below, which the view joins to the block (Python read mode spec §3).
 *
 * The code is folded until the reader opens it (Python read mode spec §2): one line with its length, the bar and the
 * output stay. Open or folded is kept per block on this device, as a query's groups are, so it writes nothing.
 */
export default function PythonBlock({
  code,
  notePath,
  number,
  canWrite,
  kept: keptBelow = false,
  onKeep,
  onInsert,
}: {
  code: string;
  notePath: string;
  number: number;
  end: number;
  canWrite: boolean;
  kept?: boolean;
  /** Keeps the output of the run that ended at `ran` in the note; says in a sentence how it came out. */
  onKeep?(items: OutputItem[], ran: Date | undefined): Promise<string | void> | void;
  /** Writes a table of the output right below the block (ADR 0113); says in a sentence how it came out. */
  onInsert?(table: Table): Promise<string>;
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
  // The keep whose answer counts: a Clear or a new run ends it, and its late answer is dropped.
  const keeping = useRef(0);
  const clear = () => {
    keeping.current++;
    output.clear();
    setKept(null);
  };
  const keep = async () => {
    if (kept?.busy) return;
    const mine = ++keeping.current;
    setKept({ said: "", busy: true });
    let said: string;
    try {
      said = (await onKeep?.(output.items, ran)) || "";
    } catch {
      said = t("python.block.keepFailed");
    }
    if (keeping.current === mine) setKept({ said, busy: false });
  };
  const highlighted = useHighlighted(code);
  const pre = (
    <pre id={codeId} hidden={!open} className={codeClass}>
      <code className="language-python">{highlighted}</code>
    </pre>
  );
  return (
    <section
      aria-label={t("python.block.label", { number })}
      data-python-block={number}
      className={`overflow-hidden border border-line bg-surface ${keptBelow ? "mt-3 rounded-t-[10px]" : "my-3 rounded-[10px]"}`}
    >
      {unavailable === null ? (
        <PythonBar control={bar} code={code} notePath={notePath} frontmatter={() => frontmatterOf(nq?.content ?? "")} onRun={clear} onMessage={output.take} onPhase={onPhase} said={kept?.said} />
      ) : (
        unavailable && <Unavailable reason={unavailable} />
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={codeId}
        onClick={() => setOpen(!open)}
        className={`flex min-h-9 w-full items-center gap-1.5 px-2.5 text-left text-[0.8125rem] text-muted hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${open ? "border-b border-line" : ""}`}
      >
        <ChevronRight size={15} aria-hidden className={`flex-none transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <span className="font-medium text-text-body">{t("python.block.code")}</span>
        <span>{linesText(code)}</span>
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
