// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowLeft, X } from "lucide-react";
import { createContext, useContext, useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";

/**
 * Set where a sheet's content is a page of a window (the History hub's tabs, UX package spec §4): the sheet is then
 * its content in place, with no frame and no close button; a step of it keeps its title and its way back.
 */
export const InPlace = createContext(false);

/**
 * A sheet from the bottom (centred on wide screens) with a title, a close button and, inside a step of it, a way
 * back. Escape and a tap beside it close it, as the outline's; Escape inside a step goes back.
 */
export function Sheet(props: { title: string; onClose(): void; onBack?(): void; backLabel?: string; children: ReactNode }) {
  return useContext(InPlace) ? <SheetInPlace {...props} /> : <SheetDialog {...props} />;
}

function SheetInPlace({ title, onBack, backLabel, children }: { title: string; onBack?(): void; backLabel?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <section aria-labelledby={onBack ? `${id}-title` : undefined} className="flex flex-col gap-3">
      {onBack && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label={backLabel ?? t("common.back")}
            onClick={onBack}
            className="-ml-3 flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
          >
            <ArrowLeft size={20} aria-hidden />
          </button>
          <h3 id={`${id}-title`} className="min-w-0 flex-1 truncate text-[1.0625rem] font-bold text-text">
            {title}
          </h3>
        </div>
      )}
      {children}
    </section>
  );
}

function SheetDialog({ title, onClose, onBack, backLabel, children }: { title: string; onClose(): void; onBack?(): void; backLabel?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onBack ?? onClose, undefined, { onOutside: onClose });
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-[85dvh] w-full max-w-xl flex-col rounded-t-[16px] border border-line bg-surface pb-[max(16px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <div className="flex flex-none items-center gap-1 py-2 pr-2 pl-[1.125rem]">
          {onBack && (
            <button
              type="button"
              aria-label={backLabel ?? t("common.back")}
              onClick={onBack}
              className="-ml-3 flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ArrowLeft size={20} aria-hidden />
            </button>
          )}
          <h2 id={`${id}-title`} tabIndex={-1} data-autofocus className="min-w-0 flex-1 truncate text-[1.25rem] font-bold text-text focus:outline-none">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t("components.sheet.close", { title: title.toLowerCase() })}
            onClick={onClose}
            className="flex size-11 flex-none items-center justify-center rounded-[10px] text-text-body focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X size={22} aria-hidden />
          </button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[1.125rem] pb-1">{children}</div>
      </div>
    </div>
  );
}

/** "312 B", "4.2 KB", "1.1 MB": a note's size in bytes, for a list. */
export function sizeText(bytes: number) {
  const one = (n: number) => n.toLocaleString(formatLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${one(bytes / 1024)} KB`;
  return `${one(bytes / 1024 / 1024)} MB`;
}

/** "25 Oct 2026, 09:00": a moment in the reader's time zone. */
export const timeText = (iso: string) => new Date(iso).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" });
