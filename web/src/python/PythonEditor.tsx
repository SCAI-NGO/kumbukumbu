// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's editor in the block overlay (preview spec §3.2): its code in the code editor, with the Read mode
// block's bar and output, so code can be tried before Done. No Keep output: the overlay writes only the block's code.
// It completes from the note's Python once a block has run (Python session tools spec §3).
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import CodeEditor from "../editor/CodeEditor";
import type { BlockEditorProps } from "../note/blocks/BlockOverlay";
import { frontmatterOf } from "./bridge";
import { sessionCompletion } from "./completion";
import { PythonBar, Unavailable, useNoteSession, useUnavailable, type BarControl } from "./PythonBar";
import { PythonOutput, useOutput } from "./PythonOutput";

export default function PythonEditor({ text, path, note, onChange }: BlockEditorProps) {
  const { t } = useTranslation();
  const [code, setCode] = useState(text);
  const unavailable = useUnavailable();
  const output = useOutput();
  const bar = useRef<BarControl>(null);
  // Completion asks the note's Python, once a run has started it (ADR 0109).
  const session = useNoteSession(path ?? null);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [complete] = useState(() => sessionCompletion(() => sessionRef.current));
  const change = (next: string) => {
    setCode(next);
    onChange(next === text ? null : next);
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {path &&
        (unavailable === null ? (
          <PythonBar control={bar} code={code} notePath={path} frontmatter={() => frontmatterOf(note ?? "")} onRun={output.clear} onMessage={output.take} />
        ) : (
          unavailable && <Unavailable reason={unavailable} />
        ))}
      <div className="min-h-40 flex-1">
        <CodeEditor value={code} onChange={change} language="python" label={t("python.editor.label")} onRun={() => bar.current?.run()} complete={complete} autoFocus />
      </div>
      {output.items.length > 0 && (
        <div className="max-h-[40%] flex-none overflow-auto border-t border-line">
          <PythonOutput items={output.items} />
        </div>
      )}
    </div>
  );
}
