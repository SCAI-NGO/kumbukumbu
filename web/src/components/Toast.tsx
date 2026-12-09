// SPDX-License-Identifier: AGPL-3.0-or-later
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import { errorText } from "../api/error-text";

/** Long enough to read the message and reach Undo (UX package spec §1). */
export const TOAST_MS = 6_000;

/** One of the message's choices: Undo, View in trash. A choice that fails says why in the message, which then stays. */
export type ToastAction = { label: string; run(): unknown };

type Shown = { message: string; actions: ToastAction[]; n: number };

const useToastState = create<{ shown: Shown | null }>()(() => ({ shown: null }));
let shown = 0;

/**
 * A short message at the bottom with its choices, as "“Plan” moved to trash · Undo" (spec §0.5: what lands in the
 * trash is not asked about, it is offered back). One at a time: a newer one replaces it, so Undo always takes back the
 * latest.
 */
export function showToast(message: string, actions: ToastAction[] = []) {
  useToastState.setState({ shown: { message, actions, n: ++shown } });
}

export const dismissToast = () => useToastState.setState({ shown: null });

/** Where the message shows: once, in the signed-in shell. */
export function Toasts() {
  const current = useToastState((s) => s.shown);
  return current && <Toast key={current.n} {...current} />;
}

const choiceClass = "min-h-12 min-w-12 px-1.5 text-center font-medium text-accent-text underline-offset-4 hover:underline disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

function Toast({ message, actions }: Shown) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (busy || problem) return;
    const timer = setTimeout(dismissToast, TOAST_MS);
    return () => clearTimeout(timer);
  }, [busy, problem]);

  const choose = async (action: ToastAction) => {
    setBusy(true);
    setProblem(null);
    try {
      await action.run();
      dismissToast();
    } catch (err) {
      setProblem(errorText(err));
      setBusy(false);
    }
  };

  // Above windows (z-[55]), whose backdrop would take a click on Undo, and below menus, the palette and dialogs on top (z-[60]).
  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-[58] mx-auto flex max-w-md flex-col gap-1 rounded-[12px] border border-line bg-surface-2 py-1 pr-1.5 pl-3.5 text-sm text-text shadow-lg"
    >
      <div className="flex flex-wrap items-center">
        <span className="min-w-0">{message}</span>
        {actions.map((action) => (
          <span key={action.label} className="flex items-center">
            {/* White space kept: a flex item drops its spaces at either end. */}
            <span aria-hidden className="whitespace-pre">{" · "}</span>
            <button type="button" disabled={busy} onClick={() => choose(action)} className={choiceClass}>
              {action.label}
            </button>
          </span>
        ))}
        <button type="button" aria-label={t("components.toast.dismiss")} onClick={dismissToast} className="ml-auto flex size-12 items-center justify-center rounded-[10px] text-muted focus-visible:outline-2 focus-visible:outline-accent">
          <X size={18} aria-hidden />
        </button>
      </div>
      {problem && <p className="pb-1 text-text">{problem}</p>}
    </div>
  );
}
