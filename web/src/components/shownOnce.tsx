// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/user-client/src/components/RecoveryKeyReveal.tsx)
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router-dom";
import { useDialog } from "../hooks/useDialog";
import { primaryButtonClass, secondaryButtonClass } from "./form";
import { useHoldUpdates } from "../update/apply";

/**
 * For a secret shown once: until it was saved (downloaded or copied), reloading or closing the page asks the
 * browser's question, and leaving inside the app is blocked so the caller can ask with {@link LeaveDialog}.
 */
export function useLeaveGuard(saved: boolean) {
  const blocker = useBlocker(!saved);
  // A new release waits too: its reload would drop the secret as surely as leaving.
  useHoldUpdates(!saved);

  useEffect(() => {
    if (saved) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers ask only when returnValue is set.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);

  return blocker;
}

/** "Leave without it?": Escape stays, as the safe answer. */
export function LeaveDialog({
  id,
  title,
  text,
  leaveLabel,
  stayLabel,
  save,
  onStay,
  onLeave,
}: {
  id: string;
  title: string;
  text?: string;
  leaveLabel?: string;
  stayLabel?: string;
  /** Where leaving can save first: a third choice, the first one. While it runs, only staying is left. */
  save?: { label: string; busy: boolean; run(): void };
  onStay(): void;
  onLeave(): void;
}) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onStay);
  const stay = (
    <button type="button" onClick={onStay} className={`${save ? secondaryButtonClass : primaryButtonClass} flex-1`}>
      {stayLabel ?? t("components.leave.stay")}
    </button>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={id}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={id} className="text-lg font-bold text-text">
          {title}
        </h2>
        {text && <p className="text-text-body">{text}</p>}
        <div className="flex flex-wrap gap-3">
          {save && (
            <button type="button" onClick={save.run} disabled={save.busy} className={primaryButtonClass}>
              {save.label}
            </button>
          )}
          {!save && stay}
          <button type="button" onClick={onLeave} disabled={save?.busy} className={`${secondaryButtonClass} flex-1`}>
            {leaveLabel ?? t("components.leave.leave")}
          </button>
          {save && stay}
        </div>
      </div>
    </div>
  );
}

/**
 * Copies `value`, then says so for two seconds: the button reads "Copied" with a check, and a polite status
 * announces it (the button keeps its name, so it is not announced twice). The announcement never holds the value. A failed copy is the caller's to explain.
 */
export function CopyButton({
  value,
  label,
  name = label,
  className,
  onResult,
}: {
  value: string;
  label: string;
  /** What a screen reader hears when `label` alone would not say what is copied; it should start with the label. */
  name?: string;
  className: string;
  onResult(copied: boolean): void;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Permission denied or no secure context: the user can still select the text by hand.
      setCopied(false);
      return onResult(false);
    }
    onResult(true);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  }

  return (
    <>
      <button type="button" onClick={() => void copy()} aria-label={name} className={className}>
        {copied ? (
          <span aria-hidden className="inline-flex items-center justify-center gap-1.5">
            <Check size={16} strokeWidth={2.5} aria-hidden />
            {t("common.copied")}
          </span>
        ) : (
          label
        )}
      </button>
      <span role="status" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </>
  );
}
