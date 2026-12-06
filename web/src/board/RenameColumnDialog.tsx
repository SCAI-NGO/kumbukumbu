// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { inputClass, labelClass } from "../components/form";
import FormDialog from "./FormDialog";

/** Renames a column: the server changes the definition and every card in it in one go, or nothing. */
export default function RenameColumnDialog({ column, onCancel, onRename }: { column: string; onCancel(): void; onRename(to: string): Promise<unknown> }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState(column);
  const to = name.trim();
  return (
    <FormDialog title={t("board.renameColumn.title", { column })} submitLabel={t("common.rename")} ready={!!to && to !== column} onCancel={onCancel} onSubmit={() => onRename(to)}>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className={labelClass}>
          {t("board.renameColumn.label")}
        </label>
        <input id={id} data-autofocus value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" maxLength={64} className={inputClass} />
      </div>
      <p className="text-sm text-muted">{t("board.renameColumn.hint")}</p>
    </FormDialog>
  );
}
