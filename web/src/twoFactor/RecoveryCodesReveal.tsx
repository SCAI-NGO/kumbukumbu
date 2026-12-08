// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { CopyButton, LeaveDialog, useLeaveGuard } from "../components/shownOnce";
import { useWindowLock } from "../windows/context";

/**
 * The recovery codes, shown once, as the recovery key is: Continue unlocks after they were downloaded or copied and
 * the person ticked that they are stored. They live in component state only.
 */
export function RecoveryCodesReveal({ codes, onContinue }: { codes: readonly string[]; onContinue(): void }) {
  const { t } = useTranslation();
  const checkId = useId();
  const [saved, setSaved] = useState(false);
  const [stored, setStored] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const blocker = useLeaveGuard(saved);
  useWindowLock(t("twoFactor.codes.lock"));
  const text = codes.join("\n");

  function download() {
    const url = URL.createObjectURL(new Blob([t("twoFactor.codes.file", { codes: text })], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "kumbu-recovery-codes.txt";
    link.click();
    // Not in the same tick: Safari can lose the download when the URL goes before it started.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-text-body">{t("twoFactor.codes.lead")}</p>
      <div className="flex flex-col gap-1.5">
        <p className={labelClass}>{t("twoFactor.codes.label")}</p>
        <ul
          aria-label={t("twoFactor.codes.label")}
          className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-[12px] border border-line bg-surface p-4 font-mono text-base tracking-[0.08em] text-text select-all"
        >
          {codes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      </div>
      <div className="flex gap-3">
        <button type="button" onClick={download} className={`${secondaryButtonClass} flex-1`}>
          {t("twoFactor.codes.download")}
        </button>
        <CopyButton
          value={text}
          label={saved && !copyFailed ? t("components.recoveryKey.copyAgain") : t("common.copy")}
          className={`${secondaryButtonClass} flex-1`}
          onResult={(ok) => {
            setCopyFailed(!ok);
            if (ok) setSaved(true);
          }}
        />
      </div>
      {copyFailed && (
        <p aria-live="polite" className="text-sm text-text">
          {t("components.recoveryKey.copyFailed")}
        </p>
      )}
      <label htmlFor={checkId} className="flex min-h-11 items-center gap-3 text-text">
        <input id={checkId} type="checkbox" checked={stored} onChange={(e) => setStored(e.target.checked)} className="size-5 shrink-0 accent-accent" />
        {t("twoFactor.codes.stored")}
      </label>
      {!saved && (
        <p id={`${checkId}-hint`} className="text-sm text-text-body">
          {t("twoFactor.codes.first")}
        </p>
      )}
      <button type="button" disabled={!saved || !stored} aria-describedby={saved ? undefined : `${checkId}-hint`} onClick={onContinue} className={primaryButtonClass}>
        {t("common.continue")}
      </button>
      {blocker.state === "blocked" && (
        <LeaveDialog
          id={`${checkId}-leave`}
          title={t("twoFactor.codes.leaveTitle")}
          text={t("twoFactor.codes.leaveText")}
          onStay={() => blocker.reset?.()}
          onLeave={() => blocker.proceed?.()}
        />
      )}
    </div>
  );
}
