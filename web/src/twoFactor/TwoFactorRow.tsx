// SPDX-License-Identifier: AGPL-3.0-or-later
import { ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import ConfirmTyped from "../components/ConfirmTyped";
import { FormError } from "../components/form";
import { date } from "../routes/dates";
import { Row, rowButtonClass, RowDialog } from "../routes/settings/Row";
import { useNewRecoveryCodes, useTurnOff, useTwoFactorStatus } from "./api";
import { RecoveryCodesReveal } from "./RecoveryCodesReveal";
import SetupDialog from "./SetupDialog";
import { useStepUp } from "./stepUp";

type Open = "setup" | "codes" | "off" | null;

/** Settings › Account › Sign-in: two-factor sign-in, off or on since a date with the recovery codes left (ADR 0135). */
export function TwoFactorRow() {
  const { t } = useTranslation();
  const status = useTwoFactorStatus();
  const [open, setOpen] = useState<Open>(null);
  const on = status.data?.enabled === true;
  const close = () => setOpen(null);
  return (
    <Row
      icon={ShieldCheck}
      title={t("twoFactor.row.title")}
      status={
        status.data
          ? on
            ? t("twoFactor.row.on", { date: date(status.data.enabledAt ?? ""), left: Number(status.data.recoveryCodesLeft) })
            : t("twoFactor.row.off")
          : undefined
      }
      action={
        status.data &&
        (on ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setOpen("codes")} className={rowButtonClass}>
              {t("twoFactor.row.newCodes")}
            </button>
            <button type="button" onClick={() => setOpen("off")} className={rowButtonClass}>
              {t("twoFactor.row.turnOff")}
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setOpen("setup")} className={rowButtonClass}>
            {t("twoFactor.row.setUp")}
          </button>
        ))
      }
    >
      {status.isError && <FormError>{errorText(status.error)}</FormError>}
      {open === "setup" && <SetupDialog onClose={close} onDone={close} />}
      {open === "codes" && <NewCodesDialog onClose={close} />}
      {open === "off" && <TurnOffDialog onClose={close} />}
    </Row>
  );
}

function NewCodesDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const stepUp = useStepUp();
  const make = useNewRecoveryCodes(() => stepUp.body);
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes)
    return (
      <RowDialog title={t("twoFactor.codes.title")} onSubmit={() => {}}>
        <RecoveryCodesReveal codes={codes} onContinue={onClose} />
      </RowDialog>
    );
  return (
    <ConfirmTyped
      title={t("twoFactor.newCodes.title")}
      text={t("twoFactor.newCodes.text")}
      action={t("twoFactor.newCodes.make")}
      pending={make.isPending}
      error={make.isError ? errorText(make.error) : null}
      stepUp={stepUp}
      onConfirm={() => make.mutate(undefined, { onSuccess: (view) => setCodes(view.recoveryCodes) })}
      onClose={onClose}
    />
  );
}

function TurnOffDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const stepUp = useStepUp();
  const turnOff = useTurnOff(() => stepUp.body);
  return (
    <ConfirmTyped
      title={t("twoFactor.turnOff.title")}
      text={t("twoFactor.turnOff.text")}
      action={t("twoFactor.turnOff.action")}
      pending={turnOff.isPending}
      error={turnOff.isError ? errorText(turnOff.error) : null}
      stepUp={stepUp}
      onConfirm={() => turnOff.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    />
  );
}
