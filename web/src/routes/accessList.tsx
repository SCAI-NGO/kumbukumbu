// SPDX-License-Identifier: AGPL-3.0-or-later
import { TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { isDrive, type VaultView } from "../api/notes";
import { primaryButtonClass } from "../components/form";
import { MixedWarning, NotForAiWarning } from "./rights";

/** A row's kind, where it has one: "Obsidian device", the app a connection signed in. */
export const kindBadgeClass = "flex-none rounded-full border border-line px-2 py-0.5 text-[0.75rem] text-muted";

/**
 * The vaults a credential opens, and the warnings where it mixes a vault others write into with a private one, or
 * reaches a vault marked Not for AI (ADR 0144): on a row, a triangle that unfolds the sentences, which in full made rows
 * tall and squeezed their names (found in 0.9.0-pre.1). Folded, the sentences stay the triangle's description, so a
 * screen reader reads them all the same.
 */
export function VaultDetail({ summary, mixed, notForAi = [] }: { summary: string; mixed?: VaultView | null; notForAi?: string[] }) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  const ids = [mixed && `${id}-mixed`, notForAi.length > 0 && `${id}-ai`].filter(Boolean).join(" ");
  const label = mixed ? t(isDrive(mixed) ? "routes.accessList.mixedDrive" : "routes.accessList.mixed") : t("routes.accessList.notForAi");
  return (
    <>
      <p>
        {summary}
        {ids && (
          <button
            type="button"
            aria-label={label}
            title={label}
            aria-expanded={open}
            aria-controls={ids}
            aria-describedby={ids}
            onClick={() => setOpen((o) => !o)}
            className="ml-1.5 inline-flex size-6 items-center justify-center rounded-[6px] align-middle text-warning hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <TriangleAlert size={16} aria-hidden />
          </button>
        )}
      </p>
      {mixed && <MixedWarning vault={mixed} id={`${id}-mixed`} folded={!open} />}
      {notForAi.length > 0 && <NotForAiWarning vaults={notForAi} id={`${id}-ai`} folded={!open} />}
    </>
  );
}

/** "newest": the latest made first; "unused": the least recently used first, to find ones to revoke. */
export type UsageOrder = "newest" | "unused";

type Dated = { createdAt: string; lastUsedAt?: string | null };

/** Newest first, or never used first, then the oldest use; a stable sort, so ties keep the server's order. */
export function inUsageOrder<T extends Dated>(items: T[], order: UsageOrder): T[] {
  if (order === "newest") return [...items].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  // 0 for never used: earlier than any real use, and 0 - 0 is still a tie (unlike -Infinity).
  const used = (item: T) => (item.lastUsedAt ? new Date(item.lastUsedAt).getTime() : 0);
  return [...items].sort((a, b) => used(a) - used(b));
}

/** The page's one accent button, at its own width. */
const newButtonClass = primaryButtonClass.replace("min-h-12 w-full", "min-h-11 flex-none");

/**
 * An Access tab's row of tools (UX package spec §8): its hint, the order as a small select where there is something to
 * sort, and the button that makes a new one.
 */
export function AccessToolbar({
  hint,
  things,
  order,
  onOrder,
  sortable,
  create,
}: {
  hint: string;
  /** What the select sorts, for its name: "API keys". */
  things: string;
  order: UsageOrder;
  onOrder(order: UsageOrder): void;
  sortable: boolean;
  create: { label: string; onClick(): void };
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 basis-56 text-[0.875rem] text-text-body">{hint}</p>
      {sortable && (
        <select
          aria-label={t("routes.accessList.sort", { things })}
          value={order}
          onChange={(e) => onOrder(e.target.value as UsageOrder)}
          className="min-h-11 rounded-[8px] border border-line bg-surface-2 px-2 text-[0.875rem] text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <option value="newest">{t("routes.accessList.newest")}</option>
          <option value="unused">{t("routes.accessList.unused")}</option>
        </select>
      )}
      <button type="button" onClick={create.onClick} className={newButtonClass}>
        {create.label}
      </button>
    </div>
  );
}
