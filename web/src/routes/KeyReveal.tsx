// SPDX-License-Identifier: AGPL-3.0-or-later
// Adapted from chatsundere (apps/admin-client/src/routes/invitations/reveal-screen.tsx)
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { CopyButton, LeaveDialog, useLeaveGuard } from "../components/shownOnce";
import { useWindowLock } from "../windows/context";

/** The line that adds Kumbu² to Claude Code with this key. */
export const claudeCodeLine = (key: string) =>
  `claude mcp add --transport http kumbu ${window.location.origin}/mcp --header "Authorization: Bearer ${key}"`;

/**
 * A new API key, shown once, with copy buttons for the key and for the Claude Code line. Until one of them was
 * copied, leaving the page or closing the key asks once. The key stays in component state only.
 */
export default function KeyReveal({ name, value, onDone }: { name: string; value: string; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [saved, setSaved] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [closing, setClosing] = useState(false);
  const blocker = useLeaveGuard(saved);
  const line = claudeCodeLine(value);
  useWindowLock(t("routes.keyReveal.lock"));

  const copied = (ok: boolean) => {
    setCopyFailed(!ok);
    if (ok) setSaved(true);
  };

  const leave = {
    id: `${id}-leave`,
    title: t("routes.keyReveal.leaveTitle"),
    text: t("routes.keyReveal.leaveText"),
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-5">
      <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
        {t("routes.keyReveal.title", { name })}
      </h2>
      <p className="text-text-body">{t("routes.keyReveal.lead")}</p>

      <div className="flex flex-col gap-1.5">
        <p className={labelClass}>{t("routes.keyReveal.key")}</p>
        <pre
          aria-label={t("routes.keyReveal.key")}
          className="rounded-[12px] border border-line bg-surface p-4 font-mono text-base leading-relaxed break-all whitespace-pre-wrap text-text select-all"
        >
          {value}
        </pre>
        <CopyButton value={value} label={t("routes.keyReveal.copyKey")} className={secondaryButtonClass} onResult={copied} />
      </div>

      <div className="flex flex-col gap-1.5">
        {/* i18n-ignore: a product name */}
        <p className={labelClass}>Claude Code</p>
        <pre
          aria-label={t("routes.keyReveal.command")}
          className="rounded-[12px] border border-line bg-surface p-4 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap text-text-body select-all"
        >
          {line}
        </pre>
        <CopyButton value={line} label={t("routes.keyReveal.copyCommand")} className={secondaryButtonClass} onResult={copied} />
      </div>

      {copyFailed && (
        <p aria-live="polite" className="text-sm text-text">
          {t("routes.keyReveal.copyFailed")}
        </p>
      )}

      <button type="button" onClick={() => (saved ? onDone() : setClosing(true))} className={primaryButtonClass}>
        {t("common.done")}
      </button>

      {blocker.state === "blocked" && <LeaveDialog {...leave} onStay={() => blocker.reset?.()} onLeave={() => blocker.proceed?.()} />}
      {closing && <LeaveDialog {...leave} onStay={() => setClosing(false)} onLeave={onDone} />}
    </section>
  );
}
