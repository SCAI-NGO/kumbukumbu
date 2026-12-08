// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/users/actions.tsx)
import { useId, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "./form";
import { PasswordField } from "./PasswordField";
import { useDialog } from "../hooks/useDialog";
import { StepUpField, type StepUp } from "../twoFactor/stepUp";

/** Whether `typed` repeats `word`: its point is attention, not spelling, so case and surrounding spaces don't count. */
export const repeats = (typed: string, word: string) => typed.trim().toLowerCase() === word.toLowerCase();

/** A confirmation that is only possible after typing `word`: for actions that lock someone out, let them back in or delete for good.
 * Without `word`, only the password is asked for (`password` must be given then). */
export default function ConfirmTyped({
  title,
  text,
  word,
  action,
  pending,
  error,
  onConfirm,
  onClose,
  password,
  onPasswordChange,
  stepUp,
  children,
  onTop,
}: {
  title: string;
  text: string;
  word?: string;
  action: string;
  pending: boolean;
  error: string | null;
  onConfirm(): void;
  onClose(): void;
  /** Given, the dialog also asks for the current password: the caller keeps it in its own state. */
  password?: string;
  onPasswordChange?(value: string): void;
  /** Given, the dialog asks for the password or, with two-factor sign-in on, a code (ADR 0136), in place of `password`. */
  stepUp?: StepUp;
  /** More for the person to read or choose, between the text and the fields. */
  children?: ReactNode;
  /** Rendered at the app's root, not inside the window that asked: drawn above windows (`z-[55]`). */
  onTop?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const [typed, setTyped] = useState("");
  const ready = (word === undefined || repeats(typed, word)) && (password === undefined || password !== "") && (stepUp === undefined || stepUp.filled);

  return (
    <div className={`fixed inset-0 ${onTop ? "z-[60]" : "z-50"} flex items-end justify-center bg-bg/80 p-4 sm:items-center`}>
      <form
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onConfirm();
        }}
        className="flex w-full max-w-sm flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {title}
        </h2>
        <p className="text-text-body">{text}</p>
        {children}
        {password !== undefined && (
          <PasswordField label={t("components.confirmTyped.password")} value={password} onChange={(v) => onPasswordChange?.(v)} autoComplete="current-password" />
        )}
        {stepUp && <StepUpField stepUp={stepUp} />}
        {word !== undefined && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-word`} className={labelClass}>
              <Trans i18nKey="components.confirmTyped.typeWord" values={{ word }} components={{ word: <span className="normal-case" /> }} />
            </label>
            <input
              id={`${id}-word`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={inputClass}
            />
          </div>
        )}
        {error && <FormError>{error}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={!ready || pending} className={`${primaryButtonClass} flex-1`}>
            {action}
          </button>
        </div>
      </form>
    </div>
  );
}
