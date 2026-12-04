// SPDX-License-Identifier: AGPL-3.0-or-later
import { Ellipsis, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Menu } from "../Menu";
import { dangerButtonClass } from "../form";
import type { DataItem, Tone } from "./items";

const tones: Record<Tone, string> = {
  neutral: "bg-raised text-text-body",
  ok: "bg-success/15 text-success",
  warn: "bg-warning/15 text-warning",
  danger: "bg-danger/15 text-danger",
};

export const iconButtonClass = "flex size-11 flex-none items-center justify-center rounded-[10px] text-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent";

/** A status pill: only where it says something (spec §0.13). */
export const StatusPill = ({ label, tone }: { label: string; tone: Tone }) => (
  <span className={`flex-none rounded-full px-2.5 py-0.5 text-[12px] font-medium ${tones[tone]}`}>{label}</span>
);

export function ItemIcon({ icon }: { icon: DataItem["icon"] }) {
  if (!icon) return null;
  if ("avatar" in icon)
    return (
      <span aria-hidden className="flex size-9 flex-none items-center justify-center rounded-full bg-raised text-[14px] font-medium text-text-body">
        {icon.avatar.slice(0, 1).toUpperCase()}
      </span>
    );
  const Icon = icon;
  return <Icon size={20} strokeWidth={1.8} aria-hidden className="flex-none text-muted" />;
}

/** The row's primary action: an accent button when it is the thing to do now, a ghost one otherwise (spec §10.2). */
export function PrimaryButton({ action }: { action: NonNullable<DataItem["primaryAction"]> }) {
  return (
    <button
      type="button"
      data-primary
      disabled={action.disabled}
      onClick={action.onSelect}
      className={`min-h-9 flex-none rounded-[8px] px-3 text-[14px] font-medium disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent ${
        action.now ? "bg-accent text-on-accent" : action.outline ? "border border-accent text-accent-text hover:bg-surface-2" : "border border-line text-text hover:bg-surface-2"
      }`}
    >
      {action.label}
    </button>
  );
}

/** The row's ⋯ and its quiet remove icon: the parts after the primary action. */
export function RowTools({ item, onRemove }: { item: DataItem; onRemove(): void }) {
  return (
    <>
      {item.removal && (
        <button type="button" aria-label={item.removal.label} title={item.removal.label} onClick={item.removal.dialog ? item.removal.run : onRemove} className={iconButtonClass}>
          <Trash2 size={18} aria-hidden />
        </button>
      )}
      {item.actions && item.actions.length > 0 && (
        <Menu label={`Actions for ${item.title}`} title={`Actions for ${item.title}`} items={item.actions} placement="below" className={iconButtonClass}>
          <Ellipsis size={18} aria-hidden />
        </Menu>
      )}
    </>
  );
}

/** The inline confirmation of a removal, in place of the row's tools (spec §10.2): its consequence, Cancel and the verb. */
export function ConfirmRemoval({ item, onCancel }: { item: DataItem; onCancel(): void }) {
  const removal = item.removal!;
  return (
    <div role="group" aria-label={`${removal.label}?`} className="flex w-full flex-col gap-2 py-1">
      <p className="text-[14px] text-text-body">{removal.consequence}</p>
      <div className="flex justify-end gap-2">
        <button type="button" autoFocus onClick={onCancel} className="min-h-11 rounded-[8px] px-3 text-[15px] text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
          Cancel
        </button>
        <button type="button" onClick={removal.run} className={dangerButtonClass}>
          {removal.label}
        </button>
      </div>
    </div>
  );
}

/**
 * One item as one row (UX package spec §10.2): icon, title over a muted meta line, its status pill, its primary action,
 * a quiet remove icon and its ⋯. No cards, no buttons stacked under it.
 */
export default function ListRow({ item, children }: { item: DataItem; children?: ReactNode }) {
  const [removing, setRemoving] = useState(false);
  return (
    <div className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2">
      <ItemIcon icon={item.icon} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] text-text">{item.title}</p>
        {item.meta && <p className="truncate text-[13px] text-muted">{item.meta}</p>}
      </div>
      {children}
      {item.status && <StatusPill {...item.status} />}
      {item.primaryAction && !removing && <PrimaryButton action={item.primaryAction} />}
      {removing ? <ConfirmRemoval item={item} onCancel={() => setRemoving(false)} /> : <RowTools item={item} onRemove={() => setRemoving(true)} />}
    </div>
  );
}
