// SPDX-License-Identifier: AGPL-3.0-or-later
// A python block's kept output in Read mode (Python read mode spec §3): what Keep output wrote, framed as the block's
// own, right under it, with the time of the run that made it. Not folded with the code: the output is what the note says.
import type { ReactNode } from "react";
import { timeText } from "../components/Sheet";

export default function KeptOutput({ ran, lines, children }: { ran: string | null; lines: Record<string, unknown>; children: ReactNode }) {
  return (
    <div
      {...lines}
      role="group"
      aria-label="Kept output"
      data-python-output
      className="mb-3 rounded-b-[10px] border border-t-0 border-line px-3 pt-2 pb-1 [&>pre]:my-2 [&>div]:my-2"
    >
      <p className="text-[12px] text-muted">
        <span className="font-medium text-text-body">Kept output</span>
        {ran && ` · ran ${timeText(ran)}`}
      </p>
      {children}
    </div>
  );
}
