// SPDX-License-Identifier: AGPL-3.0-or-later
import { Ellipsis, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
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
  <span className={`flex-none rounded-full px-2.5 py-0.5 text-[0.75rem] font-medium ${tones[tone]}`}>{label}</span>
);

export function ItemIcon({ icon }: { icon: DataItem["icon"] }) {
  if (!icon) return null;
  if ("avatar" in icon)
    return (
      <span aria-hidden className="flex size-9 flex-none items-center justify-center rounded-full bg-raised text-[0.875rem] font-medium text-text-body">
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
      className={`min-h-9 flex-none rounded-[8px] px-3 text-[0.875rem] font-medium disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent ${
        action.now ? "bg-accent text-on-accent" : action.outline ? "border border-accent text-accent-text hover:bg-surface-2" : "border border-line text-text hover:bg-surface-2"
      }`}
    >
      {action.label}
    </button>
  );
}

/** The row's ⋯ and its quiet remove icon: the parts after the primary action. */
export function RowTools({ item, onRemove, removeRef }: { item: DataItem; onRemove(): void; removeRef?: RefObject<HTMLButtonElement | null> }) {
  const { t } = useTranslation();
  return (
    <>
      {item.removal && (
        <button ref={removeRef} type="button" aria-label={item.removal.label} title={item.removal.label} onClick={item.removal.dialog ? item.removal.run : onRemove} className={iconButtonClass}>
          <Trash2 size={18} aria-hidden />
        </button>
      )}
      {item.actions && item.actions.length > 0 && (
        // Found by Shift+F10 on the row (ListView), by this mark rather than by its translated name.
        <span data-row-actions className="contents">
          <Menu label={t("components.list.actionsFor", { title: item.title })} title={t("components.list.actionsFor", { title: item.title })} items={item.actions} placement="below" className={iconButtonClass}>
            <Ellipsis size={18} aria-hidden />
          </Menu>
        </span>
      )}
    </>
  );
}

/** The inline confirmation of a removal, in place of the row's tools (spec §10.2): its consequence, Cancel and the verb. */
export function ConfirmRemoval({ item, onCancel }: { item: DataItem; onCancel(): void }) {
  const { t } = useTranslation();
  const removal = item.removal!;
  return (
    <div role="group" aria-label={removal.question ?? t("components.list.removeQuestion", { label: removal.label })} className="flex w-full flex-col gap-2 py-1">
      {removal.question && <p className="text-[0.875rem] font-medium text-text">{removal.question}</p>}
      <p className="text-[0.875rem] text-text-body">{removal.consequence}</p>
      <div className="flex justify-end gap-2">
        <button type="button" autoFocus onClick={onCancel} className="min-h-11 rounded-[8px] px-3 text-[0.9375rem] text-text hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent">
          {t("common.cancel")}
        </button>
        <button type="button" onClick={removal.run} className={dangerButtonClass}>
          {removal.label}
        </button>
      </div>
    </div>
  );
}

/** The removal's state: a cancelled question gives focus back to the remove icon. */
export function useRemoving() {
  const [removing, setRemoving] = useState(false);
  const removeRef = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (!removing && asked.current) removeRef.current?.focus();
    asked.current = removing;
  }, [removing]);
  return { removing, setRemoving, removeRef };
}

/**
 * The title over its meta line, the meta's link at its end, then the badge and status pill: under the text rather than
 * beside it, so they wrap instead of squeezing the title and its vaults at any width.
 */
export function TitleBlock({ item }: { item: DataItem }) {
  return (
    <div className="min-w-0 flex-1">
      {item.href ? (
        <Link
          to={item.href.to}
          replace={item.href.replace}
          state={item.href.state}
          className={`block min-w-0 break-words text-[0.9375rem] text-text hover:underline focus-visible:outline-2 focus-visible:outline-accent${item.mono ? " font-mono" : ""}`}
        >
          {item.title}
        </Link>
      ) : (
        <p className={`truncate text-[0.9375rem] text-text${item.mono ? " font-mono" : ""}`}>{item.title}</p>
      )}
      {item.detail && <div className="break-words text-[0.8125rem] text-text-body">{item.detail}</div>}
      {(item.meta || item.link) && (
        <p className="break-words text-[0.8125rem] text-muted">
          {item.meta}
          {item.meta && item.link && " · "}
          {item.link && (
            <Link to={item.link.to} aria-label={item.link.ariaLabel} className="text-accent-text underline underline-offset-[3px]">
              {item.link.label}
            </Link>
          )}
        </p>
      )}
      {(item.badge || item.status) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {item.badge}
          {item.status && <StatusPill {...item.status} />}
        </div>
      )}
    </div>
  );
}

/**
 * One item as one row (UX package spec §10.2): icon, title over a muted meta line and its pills, its control, its primary
 * action, a quiet remove icon and its ⋯. No cards, no buttons stacked under it.
 */
export default function ListRow({ item, children }: { item: DataItem; children?: ReactNode }) {
  const { removing, setRemoving, removeRef } = useRemoving();
  return (
    <div className="flex min-h-14 flex-wrap items-center gap-3 px-3 py-2">
      {item.lead}
      <ItemIcon icon={item.icon} />
      <TitleBlock item={item} />
      {children}
      {item.control}
      {item.primaryAction && !removing && <PrimaryButton action={item.primaryAction} />}
      {removing ? <ConfirmRemoval item={item} onCancel={() => setRemoving(false)} /> : <RowTools item={item} removeRef={removeRef} onRemove={() => setRemoving(true)} />}
    </div>
  );
}
