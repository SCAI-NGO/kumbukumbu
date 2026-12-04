// SPDX-License-Identifier: AGPL-3.0-or-later
import { primaryButtonClass } from "../components/form";
import { MixedWarning } from "./rights";

/** A row's kind, where it has one: "Obsidian device", the app a connection signed in. */
export const kindBadgeClass = "flex-none rounded-full border border-line px-2 py-0.5 text-[12px] text-muted";

/** The vaults a credential opens, and the warning where it mixes a vault others write into with a private one. */
export function VaultDetail({ summary, mixed }: { summary: string; mixed?: string | null }) {
  return (
    <>
      <p>{summary}</p>
      {mixed && <MixedWarning vault={mixed} />}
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
  return (
    <div className="flex flex-wrap items-center gap-3">
      <p className="min-w-0 flex-1 basis-56 text-[14px] text-text-body">{hint}</p>
      {sortable && (
        <select
          aria-label={`Sort ${things}`}
          value={order}
          onChange={(e) => onOrder(e.target.value as UsageOrder)}
          className="min-h-11 rounded-[8px] border border-line bg-surface-2 px-2 text-[14px] text-text focus-visible:outline-2 focus-visible:outline-accent"
        >
          <option value="newest">Newest first</option>
          <option value="unused">Least recently used</option>
        </select>
      )}
      <button type="button" onClick={create.onClick} className={newButtonClass}>
        {create.label}
      </button>
    </div>
  );
}
