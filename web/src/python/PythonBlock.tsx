// SPDX-License-Identifier: AGPL-3.0-or-later
// A ```python block of the note shown, in Read mode (preview spec §3.1): the bar, the code, and the output of its runs.
import { useState } from "react";
import { useNoteQuery } from "../queries/noteQuery";
import { frontmatterOf } from "./bridge";
import { PythonBar, Unavailable, useUnavailable, type Phase } from "./PythonBar";
import { PythonOutput, useOutput, type OutputItem } from "./PythonOutput";

const codeClass = "overflow-x-auto bg-surface px-3.5 py-3 font-mono text-[12.5px] leading-[1.6] text-text-body";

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
  onKeep?(items: OutputItem[]): void;
}) {
  const unavailable = useUnavailable();
  const output = useOutput();
  const nq = useNoteQuery();
  // Keep output and Clear wait for the run to end: a half-made output is neither kept nor cleared under it.
  const [phase, setPhase] = useState<Phase>("idle");
  const pre = (
    <pre className={codeClass}>
      <code className="language-python">{code}</code>
    </pre>
  );
  return (
    <section aria-label={`Python block ${number}`} data-python-block={number} className="my-3 overflow-hidden rounded-[10px] border border-line bg-surface">
      {unavailable === null ? (
        <PythonBar code={code} notePath={notePath} frontmatter={() => frontmatterOf(nq?.content ?? "")} onRun={output.clear} onMessage={output.take} onPhase={setPhase} />
      ) : (
        unavailable && <Unavailable reason={unavailable} />
      )}
      {pre}
      {output.items.length > 0 && (
        <div className="border-t border-line">
          <PythonOutput items={output.items} />
          {phase === "idle" && (
            <div className="flex gap-2 px-2 pb-2">
              {canWrite && (
                <button
                  type="button"
                  onClick={() => onKeep?.(output.items)}
                  className="min-h-8 rounded-[6px] border border-line bg-surface-2 px-2.5 text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-accent"
                >
                  Keep output
                </button>
              )}
              <button type="button" onClick={output.clear} className="min-h-8 rounded-[6px] px-2.5 text-sm text-text-body focus-visible:outline-2 focus-visible:outline-accent">
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
