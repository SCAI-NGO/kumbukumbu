// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { crumbOf, titleOf } from "../api/paths";
import SourceMark from "../external/SourceMark";
import type { SearchResult } from "./useSearch";

/** The snippet as plain text: the server sends the matching line with its Markdown syntax. */
const plain = (s: string) =>
  s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
    .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+\.\s+)/, "")
    .replace(/[*_`~]/g, "")
    .trim();

/** The score as a whole percentage, 0 to 100. */
export const percent = (score: number | string) => Math.round(Math.min(1, Math.max(0, Number(score) || 0)) * 100);

/** A hit: its title, place, excerpt, score and reason; a drive's marked in the drive's colour and in words. */
export default function SearchResultCard({ result, onOpen }: { result: SearchResult; onOpen(): void }) {
  const { t } = useTranslation();
  // A null score means ranked by words only: no relevance to claim, so no bar and no percentage.
  const pct = result.score == null ? null : percent(result.score);
  return (
    <button
      type="button"
      data-opens-note
      onClick={onOpen}
      className="flex min-h-11 w-full flex-col gap-1.5 rounded-[12px] border border-line bg-surface px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate font-medium text-text">{titleOf(result.path)}</span>
        {result.external && <SourceMark type={result.external} />}
      </span>
      <span className="truncate font-mono text-[0.75rem] text-dim">{crumbOf(result.path)}</span>
      {/* A drive's file is read live for its excerpt (WebDAV drives design §6.3): with its server out of reach, the hit stays. */}
      {result.excerptUnavailable ? (
        <span className="text-[0.875rem] text-muted italic">{t("search.result.excerptUnavailable")}</span>
      ) : (
        result.snippet && <span className="line-clamp-2 text-[0.875rem] text-text-body">{plain(result.snippet)}</span>
      )}
      <span className="flex items-center gap-2.5">
        {pct !== null && (
          <>
            <span
              role="meter"
              aria-label={t("search.result.score")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2"
            >
              <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
            </span>
            <span className="flex-none font-mono text-[0.75rem] text-muted">{pct}%</span>
          </>
        )}
        {result.drive && <span className="flex-none rounded-full border border-current px-2 font-mono text-[0.6875rem] text-kind-drive">{t("search.result.drive")}</span>}
        <span className={`flex-none rounded-full bg-surface-2 px-2 py-0.5 font-mono text-[0.6875rem] text-accent-text`}>{result.reason}</span>
      </span>
    </button>
  );
}
