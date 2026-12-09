// SPDX-License-Identifier: AGPL-3.0-or-later
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import { CopyButton } from "../components/shownOnce";
import { RowDialog } from "../routes/settings/Row";
import { useNewSecret, useTurnOn } from "./api";
import { CodeField } from "./CodeField";
import { RecoveryCodesReveal } from "./RecoveryCodesReveal";

/** The secret in groups of four, as authenticator apps show a key typed in by hand. */
export const grouped = (secret: string) => secret.replace(/(.{4})(?=.)/g, "$1 ");

/**
 * Turning two-factor sign-in on (two-factor design §4): a new secret as a QR code and as text, a code from the app
 * to show it works and the password, then the recovery codes, shown once. Secret and codes live in component state only.
 */
export default function SetupDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useTranslation();
  const secret = useNewSecret();
  const turnOn = useTurnOn();
  const [code, setCode] = useState("");
  // The password itself, as nothing else proves it is the person: a factor enrolled by a stolen session would pass
  // every step-up after (ADR 0136).
  const [password, setPassword] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const start = secret.mutate;

  useEffect(() => start(), [start]);

  const uri = secret.data?.uri;
  useEffect(() => {
    if (!uri) return;
    let current = true;
    // SVG needs no canvas; the data URL goes to an <img> and nowhere else.
    QRCode.toString(uri, { type: "svg", margin: 2, errorCorrectionLevel: "M" })
      .then((svg) => current && setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`))
      .catch(() => current && setQr(null));
    return () => {
      current = false;
    };
  }, [uri]);

  if (codes)
    return (
      // Shown once: neither Esc nor Cancel closes the dialog before they are stored.
      <RowDialog title={t("twoFactor.codes.title")} onSubmit={() => {}}>
        <RecoveryCodesReveal codes={codes} onContinue={onDone} />
      </RowDialog>
    );

  const submit = () => {
    if (!secret.data || code.trim() === "" || password === "" || turnOn.isPending) return;
    turnOn.mutate({ secret: secret.data.secret, code, password }, { onSuccess: (view) => (setPassword(""), setCodes(view.recoveryCodes)) });
  };

  return (
    <RowDialog title={t("twoFactor.setup.title")} onSubmit={submit} onClose={onClose} busy={secret.isPending || turnOn.isPending}>
      {secret.isPending && <p className="text-text-body">{t("twoFactor.setup.busy")}</p>}
      {secret.isError && <FormError>{errorText(secret.error)}</FormError>}
      {secret.data && (
        <>
          <p className="text-text-body">{t("twoFactor.setup.scan")}</p>
          {qr && <img src={qr} alt={t("twoFactor.setup.qr")} className="mx-auto size-48 rounded-[8px] bg-white" />}
          <div className="flex flex-col gap-1.5">
            <p className={labelClass}>{t("twoFactor.setup.manual")}</p>
            <pre className="rounded-[12px] border border-line bg-surface p-3 font-mono text-sm break-all whitespace-pre-wrap text-text select-all">
              {grouped(secret.data.secret)}
            </pre>
            <CopyButton value={secret.data.secret} label={t("twoFactor.setup.copyKey")} className={secondaryButtonClass} onResult={() => {}} />
          </div>
          <p className="text-text-body">{t("twoFactor.setup.confirm")}</p>
          <CodeField value={code} onChange={setCode} />
          <PasswordField label={t("components.confirmTyped.password")} value={password} onChange={setPassword} autoComplete="current-password" />
        </>
      )}
      {turnOn.isError && <FormError>{errorText(turnOn.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={!secret.data || code.trim() === "" || password === "" || turnOn.isPending} className={`${primaryButtonClass} flex-1`}>
          {t("twoFactor.setup.turnOn")}
        </button>
      </div>
    </RowDialog>
  );
}
