// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { isDrive, useVaults } from "../api/notes";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { exportUrl } from "./exportUrl";
import { useExport } from "./useExport";
import { StepUpField, useStepUp } from "../twoFactor/stepUp";

/**
 * Every vault of the user, all ticked; any can be unticked. A vault being re-encrypted can't be exported until it is
 * done. The password is asked for every time: an export takes the notes out of their encryption in one go.
 */
export default function ExportDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const vaults = useVaults();
  // A drive's files are on its server, and its settings hold a credential: the export leaves drives out (WebDAV drives design §7).
  const listed = vaults.data?.filter((v) => !isDrive(v));
  // The unticked ones, so a vault that appears while the dialog is open starts ticked like the rest.
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const stepUp = useStepUp();
  const exporting = useExport();
  const chosen = (listed ?? []).filter((v) => !v.pending && !unticked.has(v.name)).map((v) => v.name);

  const toggle = (name: string) =>
    setUnticked((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={async (e) => {
          e.preventDefault();
          if (chosen.length === 0 || !stepUp.filled) return;
          if (await exporting.start(exportUrl(chosen), stepUp.body)) onClose();
        }}
        className="flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("data.export.title")}
        </h2>
        <p className="text-text-body">{t("data.export.intro")}</p>
        {vaults.isPending && <p className="text-muted">{t("data.export.loading")}</p>}
        {vaults.isError && <FormError>{errorText(vaults.error)}</FormError>}
        {listed?.length === 0 && <p className="text-muted">{t("data.export.none")}</p>}
        {listed && listed.length > 0 && (
          <ul className="flex flex-col gap-2">
            {listed.map((vault) => (
              <li key={vault.name}>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={!vault.pending && !unticked.has(vault.name)}
                    disabled={vault.pending}
                    onChange={() => toggle(vault.name)}
                    className="size-4 shrink-0 accent-accent"
                  />
                  <span className="min-w-0 flex-1 break-words text-text">{vault.name}</span>
                  <span className="shrink-0 text-sm text-muted">{vault.pending ? t("data.export.reencrypting") : t("data.export.notes", { count: Number(vault.notes), n: Number(vault.notes).toLocaleString(formatLocale()) })}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <StepUpField stepUp={stepUp} passwordLabel={t("data.export.password")} />
        {exporting.error && <FormError>{exporting.error}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={chosen.length === 0 || !stepUp.filled || exporting.pending} className={`${primaryButtonClass} flex-1`}>
            {t("data.export.submit")}
          </button>
        </div>
      </form>
    </div>
  );
}
