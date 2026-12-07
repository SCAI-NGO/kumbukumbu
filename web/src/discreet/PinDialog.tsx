// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useRef, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { errorText } from "../api/error-text";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { segmentClass } from "../routes/accessForm";
import { useReveal } from "./api";
import { minutesOf, readTimeout, timeouts, writeTimeout } from "./timeout";

/**
 * "More vaults": the PIN, and how long the discreet vaults stay shown, preselected with this device's last choice. It
 * looks and answers the same whether or not she has a PIN or discreet vaults (spec §3.6): a wrong PIN and none set are
 * one sentence, and the field is cleared for the next try. Below the field, the same for everyone, where the PIN is
 * set; following that link calls `onSettings` if given, else `onClose`.
 */
export default function PinDialog({ onClose, onSettings }: { onClose(): void; onSettings?(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const [pin, setPin] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const [choice, setChoice] = useState(readTimeout);
  const reveal = useReveal(pin);
  const complete = /^[0-9]{4,6}$/.test(pin);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!complete || reveal.isPending) return;
    writeTimeout(choice);
    reveal.mutate(minutesOf(choice), {
      onSuccess: onClose,
      onError: () => {
        setPin("");
        field.current?.focus();
      },
    });
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-dvh w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
          {t("discreet.pinDialog.title")}
        </h2>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-pin`} className={labelClass}>
              {t("discreet.pinDialog.pin")}
            </label>
            {/* A text field masked by k-pin, not a password field, which a browser would offer to save as the account's password; the data-* attributes tell password managers to leave it alone. */}
            <input
              ref={field}
              id={`${id}-pin`}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              spellCheck={false}
              maxLength={6}
              aria-describedby={`${id}-hint`}
              aria-invalid={reveal.isError || undefined}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, "").slice(0, 6));
                reveal.reset();
              }}
              data-autofocus
              data-bwignore="true"
              data-1p-ignore="true"
              data-lpignore="true"
              className={`${inputClass} k-pin font-mono tracking-[0.3em]`}
            />
            <p id={`${id}-hint`} className="text-sm text-muted">
              {t("discreet.pinHint")}
            </p>
            {/* For everyone, before and after a wrong PIN: it says nothing about whether one is set. */}
            <p className="text-sm text-muted">
              <Trans
                i18nKey="discreet.pinDialog.setIn"
                components={{ settings: <Link to="/settings/account/privacy#discreet-vaults" onClick={onSettings ?? onClose} className="font-medium text-accent-text underline underline-offset-2" /> }}
              />
            </p>
            {reveal.isError && <FormError>{errorText(reveal.error)}</FormError>}
          </div>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className={`${labelClass} mb-1`}>{t("discreet.pinDialog.hideAfter")}</legend>
            <div className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
              {timeouts.map((timeout) => (
                <label key={timeout} className={segmentClass}>
                  <input type="radio" name={`${id}-timeout`} value={timeout} checked={choice === timeout} onChange={() => setChoice(timeout)} className="sr-only" />
                  {timeout === "never" ? t("discreet.pinDialog.never") : t("discreet.minutes", { count: Number(timeout) })}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-3">
            <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
              {t("common.cancel")}
            </button>
            <button type="submit" disabled={!complete || reveal.isPending} className={`${primaryButtonClass} flex-1`}>
              {t("common.open")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
