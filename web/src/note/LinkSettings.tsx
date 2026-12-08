// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { expiryDays, expiryFrom, expiryKeys, expiryText, readerPasswordMin, useSetExpiry, useSetReaderPassword, type PublicationView } from "../api/publications";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import { useDialog } from "../hooks/useDialog";

/**
 * Who a published note's link lets in, and until when (ADR 0128): its expiry, moved from now on or lifted, and its reader
 * password, set, changed or removed. A later expiry, a new password or none may ask for the password window first, as
 * Update copy does; the refusal says so.
 */
export default function LinkSettings({ path, publication, onClose }: { path: string; publication: PublicationView; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const setExpiry = useSetExpiry(path);
  const setPassword = useSetReaderPassword(path);
  const [days, setDays] = useState<number>(0);
  const [password, setPasswordText] = useState("");
  const locked = publication.password === true;
  const error = setExpiry.error ?? setPassword.error;

  const saveExpiry = (e: FormEvent) => {
    e.preventDefault();
    setExpiry.mutate(expiryFrom(days) ?? null);
  };

  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    if (password.length < readerPasswordMin) return;
    setPassword.mutate(password, { onSuccess: () => setPasswordText("") });
  };

  const current = publication.expiresAt
    ? t(publication.expired ? "note.publication.currentExpired" : "note.publication.current", { when: expiryText(publication.expiresAt) })
    : t("note.publication.currentNever");

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-5 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
          {t("note.publication.settings")}
        </h2>
        <form onSubmit={saveExpiry} className="flex flex-col gap-2" aria-busy={setExpiry.isPending}>
          <p role="status" className="text-text-body">
            {current}
          </p>
          <label htmlFor={`${id}-expiry`} className={labelClass}>
            {t("shell.publish.expiry")}
          </label>
          <select id={`${id}-expiry`} data-autofocus value={days} onChange={(e) => setDays(Number(e.target.value))} className={inputClass}>
            {expiryDays.map((d) => (
              <option key={d} value={d}>
                {t(`shell.publish.${expiryKeys[d]}`)}
              </option>
            ))}
          </select>
          <button type="submit" disabled={setExpiry.isPending} className={`${secondaryButtonClass} self-start`}>
            {t("note.publication.saveExpiry")}
          </button>
        </form>
        <form onSubmit={savePassword} className="flex flex-col gap-2" aria-busy={setPassword.isPending}>
          <p role="status" className="text-text-body">
            {t(locked ? "note.publication.passwordOn" : "note.publication.passwordOff")}
          </p>
          <PasswordField
            label={t("note.publication.newPassword")}
            value={password}
            onChange={setPasswordText}
            autoComplete="new-password"
            hint={t("shell.publish.readerPasswordHint")}
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={setPassword.isPending || password.length < readerPasswordMin} className={secondaryButtonClass}>
              {t(locked ? "note.publication.changePassword" : "note.publication.setPassword")}
            </button>
            {locked && (
              <button type="button" disabled={setPassword.isPending} onClick={() => setPassword.mutate(null)} className={secondaryButtonClass}>
                {t("note.publication.removePassword")}
              </button>
            )}
          </div>
        </form>
        {error && <FormError>{errorText(error)}</FormError>}
        <button type="button" onClick={onClose} className={primaryButtonClass}>
          {t("common.done")}
        </button>
      </div>
    </div>
  );
}
