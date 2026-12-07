// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";
import { primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";

/**
 * Signing out offline with changes waiting (offline mode design §3a): they stay sealed and upload at the next
 * sign-in here, or go with the copy. Escape stays, as the safe answer.
 */
export default function SignOutDialog({ waiting, onStay, onSignOut }: { waiting: number; onStay(): void; onSignOut(removeCopy: boolean): void }) {
  const { t } = useTranslation();
  const dialog = useDialog<HTMLDivElement>(onStay);
  const counted = { count: waiting, n: waiting.toLocaleString(formatLocale()) };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby="sign-out-waiting" className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5">
        <h2 id="sign-out-waiting" className="text-lg font-bold text-text">
          {t("offline.signOut.title")}
        </h2>
        <p className="text-text-body">{t("offline.signOut.lead", counted)}</p>
        <div className="flex gap-3">
          <button type="button" onClick={onStay} className={`${secondaryButtonClass} flex-1`}>
            {t("offline.signOut.stay")}
          </button>
          <button type="button" onClick={() => onSignOut(false)} className={`${primaryButtonClass} flex-1`}>
            {t("offline.signOut.signOut")}
          </button>
        </div>
        <button type="button" onClick={() => onSignOut(true)} className="flex min-h-11 flex-col items-start self-start text-left text-sm text-text-body underline-offset-4 hover:underline">
          {t("offline.signOut.removeCopy")}
          <span className="text-muted">{t("offline.signOut.lost", counted)}</span>
        </button>
      </div>
    </div>
  );
}
