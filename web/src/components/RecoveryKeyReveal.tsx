// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/user-client/src/components/RecoveryKeyReveal.tsx, packages/ui-shared/src/components/ConfirmTyped.tsx)
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "./form";
import { CopyButton, LeaveDialog, useLeaveGuard } from "./shownOnce";
import { useWindowLock } from "../windows/context";

/**
 * The recovery key, shown once. Continue unlocks only after the key was downloaded or copied and the user ticked
 * that it is stored; until it was downloaded or copied, leaving the page (reload, close, back, a link) asks once.
 * The key stays in component state: never in storage, a log or the URL. The downloaded file holds the key and how
 * to keep it, but neither the username nor the instance: a file found on its own is not enough to take the account over.
 */
export function RecoveryKeyReveal({ value, onContinue }: { value: string; onContinue(): void }) {
  const { t } = useTranslation();
  const checkId = useId();
  const [saved, setSaved] = useState(false);
  const [stored, setStored] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const blocker = useLeaveGuard(saved);
  useWindowLock(t("components.recoveryKey.lock"));

  const copied = (ok: boolean) => {
    setCopyFailed(!ok);
    if (ok) setSaved(true);
  };

  function download() {
    const text = t("components.recoveryKey.file", { key: value });
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "kumbu-recovery-key.txt";
    link.click();
    // Not in the same tick: Safari can lose the download when the URL goes before it started.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaved(true);
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-text-body">{t("components.recoveryKey.lead")}</p>

      <div className="flex flex-col gap-1.5">
        <p className={labelClass}>{t("components.recoveryKey.label")}</p>
        <pre
          aria-label={t("components.recoveryKey.label")}
          className="rounded-[12px] border border-line bg-surface p-4 font-mono text-base leading-relaxed tracking-[0.08em] break-all whitespace-pre-wrap text-text select-all"
        >
          {value}
        </pre>
      </div>

      <div className="flex gap-3">
        <button type="button" onClick={download} className={`${secondaryButtonClass} flex-1`}>
          {t("components.recoveryKey.download")}
        </button>
        <CopyButton value={value} label={saved && !copyFailed ? t("components.recoveryKey.copyAgain") : t("common.copy")} className={`${secondaryButtonClass} flex-1`} onResult={copied} />
      </div>
      {copyFailed && (
        <p aria-live="polite" className="text-sm text-text">
          {t("components.recoveryKey.copyFailed")}
        </p>
      )}

      <label htmlFor={checkId} className="flex min-h-11 items-center gap-3 text-text">
        <input
          id={checkId}
          type="checkbox"
          checked={stored}
          onChange={(e) => setStored(e.target.checked)}
          className="size-5 shrink-0 accent-accent"
        />
        {t("components.recoveryKey.stored")}
      </label>

      {!saved && (
        <p id={`${checkId}-hint`} className="text-sm text-text-body">
          {t("components.recoveryKey.first")}
        </p>
      )}
      <button
        type="button"
        disabled={!saved || !stored}
        aria-describedby={saved ? undefined : `${checkId}-hint`}
        onClick={onContinue}
        className={primaryButtonClass}
      >
        {t("common.continue")}
      </button>

      {blocker.state === "blocked" && (
        <LeaveDialog
          id={`${checkId}-leave`}
          title={t("components.recoveryKey.leaveTitle")}
          text={t("components.recoveryKey.leaveText")}
          onStay={() => blocker.reset?.()}
          onLeave={() => blocker.proceed?.()}
        />
      )}
    </div>
  );
}
