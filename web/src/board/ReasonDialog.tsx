// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { inputClass, labelClass } from "../components/form";
import FormDialog from "./FormDialog";

/** The reason a move into a `reason` column takes (waiting for whom, blocked by what); the card keeps it while it stays there. */
export default function ReasonDialog({ card, column, onCancel, onMove }: { card: string; column: string; onCancel(): void; onMove(reason: string): Promise<unknown> }) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  return (
    <FormDialog title={t("board.reason.title", { card, column })} submitLabel={t("board.reason.move")} ready={!!reason.trim()} onCancel={onCancel} onSubmit={() => onMove(reason.trim())}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={labelClass}>
          {t("board.reason.label")}
        </label>
        <input id={id} data-autofocus value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" className={inputClass} />
      </div>
      <p className="text-sm text-muted">{t("board.reason.hint", { column })}</p>
    </FormDialog>
  );
}
