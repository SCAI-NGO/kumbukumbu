// SPDX-License-Identifier: AGPL-3.0-or-later
// A ```python output block where it doesn't run (a published page, an embedded note, a presentation; ADR 0106): its
// code folded, one click away, above its kept output; left out of print.
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

/** "12 lines": the code's length, said on its folded line. */
export const linesText = (code: string) => {
  const n = code === "" ? 0 : code.split("\n").length;
  return `${n} line${n === 1 ? "" : "s"}`;
};

export default function OutputOnlyCode({ lines, code, kept }: { lines: Record<string, unknown>; code: string; kept: boolean }) {
  const { t } = useTranslation();
  const text = code.replace(/\n$/, "");
  return (
    <div {...lines} data-output-only className={`${kept ? "mt-3 rounded-t-[10px]" : "my-3 rounded-[10px]"} overflow-hidden border border-line bg-surface print:hidden`}>
      <details className="group">
        <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 px-2.5 text-[0.8125rem] text-muted hover:text-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
          <ChevronRight size={15} aria-hidden className="flex-none transition-transform group-open:rotate-90 motion-reduce:transition-none" />
          <span className="font-medium text-text-body">{t("python.block.code")}</span>
          <span>{linesText(text)}</span>
        </summary>
        <pre className="overflow-x-auto border-t border-line px-3.5 py-3 font-mono text-[0.78125em] leading-[1.6] text-text-body">
          <code className="language-python">{text}</code>
        </pre>
      </details>
    </div>
  );
}
