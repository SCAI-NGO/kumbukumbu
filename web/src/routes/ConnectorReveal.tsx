// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { components } from "../api/schema";
import { labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { CopyButton } from "../components/shownOnce";
import { useWindowLock } from "../windows/context";

type Connection = components["schemas"]["ConnectionView"];

/**
 * A new connection's connector URL with what to do with it. The URL is no secret (it only says which connection
 * is meant; the app still needs the user's consent), so unlike a key there is no leave guard.
 */
export default function ConnectorReveal({ connection, onDone }: { connection: Connection; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [copyFailed, setCopyFailed] = useState(false);
  useWindowLock(t("routes.connectorReveal.lock"));

  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-5">
      <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
        {t("routes.connectorReveal.title", { name: connection.name })}
      </h2>

      <div className="flex flex-col gap-1.5">
        <p className={labelClass}>{t("routes.connectorReveal.url")}</p>
        <pre
          aria-label={t("routes.connectorReveal.url")}
          className="rounded-[12px] border border-line bg-surface p-4 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap text-text select-all"
        >
          {connection.url}
        </pre>
        <CopyButton value={connection.url} label={t("common.copy")} className={secondaryButtonClass} onResult={(ok) => setCopyFailed(!ok)} />
        {copyFailed && (
          <p aria-live="polite" className="text-sm text-text">
            {t("routes.connectorReveal.copyFailed")}
          </p>
        )}
      </div>

      <ul className="flex flex-col gap-2 text-text-body">
        <li>{t("routes.connectorReveal.step1")}</li>
        <li>{t("routes.connectorReveal.step2")}</li>
        <li>{t("routes.connectorReveal.step3", { name: connection.name })}</li>
      </ul>
      <p className="text-text-body">{t("routes.connectorReveal.others")}</p>
      <p className="text-sm text-muted">{t("routes.connectorReveal.noSecret")}</p>

      <button type="button" onClick={onDone} className={primaryButtonClass}>
        {t("common.done")}
      </button>
    </section>
  );
}
