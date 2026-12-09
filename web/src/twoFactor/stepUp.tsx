// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PasswordField } from "../components/PasswordField";
import { useSession } from "../state/session";
import { CodeField } from "./CodeField";

/**
 * What a sensitive action asks for (ADR 0136): the password, or, with two-factor sign-in on, a code from the
 * authenticator app, which is asked first. The caller sends `body` with its request and keeps nothing else.
 */
export interface StepUp {
  value: string;
  setValue(value: string): void;
  /** Whether a code is asked for rather than the password. */
  code: boolean;
  setCode(code: boolean): void;
  /** What goes into the request's body: `{ code }` or `{ password }`. */
  body: { password: string } | { code: string };
  filled: boolean;
}

export function useStepUp(): StepUp {
  const twoFactor = useSession((s) => s.twoFactor);
  const [value, setValue] = useState("");
  const [code, setCodeState] = useState(twoFactor);
  return {
    value,
    setValue,
    code,
    // The other way in starts empty: a half-typed password never goes out as a code, or the other way round.
    setCode: (next) => {
      setCodeState(next);
      setValue("");
    },
    body: code ? { code: value } : { password: value },
    filled: value.trim() !== "",
  };
}

/** The field for a `StepUp`: the code or the password, and the switch between them while two-factor sign-in is on. */
export function StepUpField({ stepUp, passwordLabel }: { stepUp: StepUp; passwordLabel?: string }) {
  const { t } = useTranslation();
  const twoFactor = useSession((s) => s.twoFactor);
  return (
    <div className="flex flex-col gap-2">
      {stepUp.code ? (
        <CodeField value={stepUp.value} onChange={stepUp.setValue} />
      ) : (
        <PasswordField label={passwordLabel ?? t("components.confirmTyped.password")} value={stepUp.value} onChange={stepUp.setValue} autoComplete="current-password" />
      )}
      {(twoFactor || stepUp.code) && (
        <button type="button" onClick={() => stepUp.setCode(!stepUp.code)} className="self-start text-sm text-accent-text underline underline-offset-2">
          {stepUp.code ? t("twoFactor.stepUp.usePassword") : t("twoFactor.stepUp.useCode")}
        </button>
      )}
    </div>
  );
}

/** What a sensitive request carries to show it is the person (ADR 0136). */
export type Proof = StepUp["body"];
