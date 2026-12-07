// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LucideIcon } from "lucide-react";
import { useId, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { StatusPill } from "../../components/list/ListRow";
import { useDialog } from "../../hooks/useDialog";

/**
 * An action of Settings › Account as a row (UX package spec §11.9): its icon, its title, one line of status or
 * explanation, and the button that does it, the dialog it opens asking for whatever it needs. `danger` draws it in a
 * red outline; `later` mutes it with a "Later" pill and no button.
 */
export function Row(props: {
  icon: LucideIcon;
  title: string;
  status?: ReactNode;
  action?: ReactNode;
  danger?: boolean;
  later?: boolean;
  /** Under the row's line, inside its frame: the discreet vaults' switches, say. */
  children?: ReactNode;
  anchor?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const Icon = props.icon;
  return (
    <div
      id={props.anchor}
      role="group"
      aria-labelledby={`${id}-title`}
      aria-describedby={props.status ? `${id}-status` : undefined}
      className={`flex flex-col gap-3 rounded-[12px] border p-4 ${props.danger ? "border-danger/60" : "border-line bg-surface"}`}
    >
      <div className={`flex flex-wrap items-center gap-3 ${props.later ? "opacity-60" : ""}`}>
        <Icon size={20} strokeWidth={1.8} aria-hidden className={`flex-none ${props.danger ? "text-danger" : "text-muted"}`} />
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`${id}-title`} className="font-medium break-words text-text">
              {props.title}
            </h2>
            {props.later && <StatusPill label={t("settings.later")} tone="neutral" />}
          </div>
          {props.status && (
            <p id={`${id}-status`} className="text-[0.875rem] text-text-body">
              {props.status}
            </p>
          )}
        </div>
        {props.action}
      </div>
      {props.children}
    </div>
  );
}

/** A row's button: a ghost at normal width, the dialog it opens named with its ellipsis. */
export const rowButtonClass =
  "min-h-11 flex-none rounded-[10px] border border-line px-4 text-[0.9375rem] text-text hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/** The frame of a row's dialog: a form, so Enter submits; Esc and Cancel close it unless `onClose` is left out. */
export function RowDialog(props: { title: string; onSubmit(): void; onClose?(): void; busy?: boolean; alert?: boolean; children: ReactNode }) {
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(() => props.onClose?.());
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role={props.alert ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-busy={props.busy}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          props.onSubmit();
        }}
        className="flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {props.title}
        </h2>
        {props.children}
      </form>
    </div>
  );
}
