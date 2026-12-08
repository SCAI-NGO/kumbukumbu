// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { inputClass, labelClass } from "../components/form";

/**
 * The code from the authenticator app: digits, which a phone's keyboard and a password manager fill as a one-time
 * code. With `recovery`, a recovery code is taken too (sign-in and recovery only), so the keyboard stays a full one.
 */
export function CodeField(props: { value: string; onChange(value: string): void; recovery?: boolean; label?: string; autoFocus?: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={labelClass}>
        {props.label ?? (props.recovery ? t("twoFactor.code.signInLabel") : t("twoFactor.code.label"))}
      </label>
      <input
        id={id}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        autoComplete="one-time-code"
        inputMode={props.recovery ? "text" : "numeric"}
        autoCapitalize={props.recovery ? "characters" : "none"}
        autoCorrect="off"
        spellCheck={false}
        maxLength={props.recovery ? 16 : 8}
        autoFocus={props.autoFocus}
        aria-describedby={`${id}-hint`}
        required
        className={`${inputClass} font-mono tracking-[0.12em]`}
      />
      <p id={`${id}-hint`} className="text-sm text-muted">
        {t("twoFactor.code.hint")}
      </p>
    </div>
  );
}
