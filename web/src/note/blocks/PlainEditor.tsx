// SPDX-License-Identifier: AGPL-3.0-or-later
import type { BlockEditorProps } from "./BlockOverlay";

/** The block's text as it is: the stand-in the frame is tried with until the table and formula editors arrive. */
export default function PlainEditor({ text, onChange }: BlockEditorProps) {
  return (
    <textarea
      aria-label="Block source"
      data-autofocus
      defaultValue={text}
      onChange={(e) => onChange(e.target.value === text ? null : e.target.value)}
      spellCheck={false}
      className="min-h-0 w-full flex-1 resize-none border-0 bg-bg px-4 py-3 font-mono text-[16px] leading-[1.65] text-text-body caret-accent outline-none"
    />
  );
}
