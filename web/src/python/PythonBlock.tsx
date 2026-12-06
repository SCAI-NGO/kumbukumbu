// SPDX-License-Identifier: AGPL-3.0-or-later
// A ```python block of the note shown, in Read mode (preview spec §3.1): the bar, the code, and the output of its runs.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNoteQuery } from "../queries/noteQuery";
import { frontmatterOf } from "./bridge";
import { PythonBar, Unavailable, useUnavailable, type Phase } from "./PythonBar";
import { PythonOutput, useOutput, type OutputItem } from "./PythonOutput";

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

/**
 * `number` is the block's among the note's python blocks (1 the first), `end` its end in the note's body: where Keep
 * output writes (spec §5.3), with `onKeep`, offered only with `canWrite`.
 */
export default function PythonBlock({
  code,
  notePath,
  number,
  canWrite,
  onKeep,
}: {
  code: string;
  notePath: string;
  number: number;
  end: number;
  canWrite: boolean;
  /** Keeps the output in the note; says in a sentence how it came out. */
  onKeep?(items: OutputItem[]): Promise<string | void> | void;
}) {
  const { t } = useTranslation();
  const unavailable = useUnavailable();
  const output = useOutput();
  const nq = useNoteQuery();
  // Keep output and Clear wait for the run to end: a half-made output is neither kept nor cleared under it.
  const [phase, setPhase] = useState<Phase>("idle");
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
      said = (await onKeep?.(output.items)) || "";
    } catch {
      said = t("python.block.keepFailed");
    }
    if (keeping.current === mine) setKept({ said, busy: false });
  };
  const highlighted = useHighlighted(code);
  const pre = (
    <pre className={codeClass}>
      <code className="language-python">{highlighted}</code>
    </pre>
  );
  return (
    <section aria-label={t("python.block.label", { number })} data-python-block={number} className="my-3 overflow-hidden rounded-[10px] border border-line bg-surface">
      {unavailable === null ? (
        <PythonBar code={code} notePath={notePath} frontmatter={() => frontmatterOf(nq?.content ?? "")} onRun={clear} onMessage={output.take} onPhase={setPhase} said={kept?.said} />
      ) : (
        unavailable && <Unavailable reason={unavailable} />
      )}
      {pre}
      {output.items.length > 0 && (
        <div className="border-t border-line">
          <PythonOutput items={output.items} />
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
              {kept?.said && <p className="self-center px-1 text-[0.8125rem] text-muted">{kept.said}</p>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
