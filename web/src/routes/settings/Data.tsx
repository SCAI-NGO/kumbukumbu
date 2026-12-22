// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, History, UserX } from "lucide-react";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { isDrive, useVaults } from "../../api/notes";
import { repeats } from "../../components/ConfirmTyped";
import SharedVaultsChoiceField, { defaultSharedVaultsChoice, type SharedVaultsChoice } from "../../components/SharedVaultsChoice";
import { dangerButtonClass, FormError, inputClass, labelClass, secondaryButtonClass } from "../../components/form";
import { showDriveDialog, useDriveRecord, useDriveVersions } from "../../drives/files";
import ExportDialog from "../../data/ExportDialog";
import ImportDialog from "../../data/ImportDialog";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { forgetLastNote } from "../../shell/lastNote";
import { Row, rowButtonClass, RowDialog } from "./Row";
import { StepUpField, useStepUp } from "../../twoFactor/stepUp";

/** Taking one's notes out: rarely used, so it lives here and not in the menus. */
export function ExportRow() {
  const { t } = useTranslation();
  const [exporting, setExporting] = useState(false);
  return (
    <Row
      icon={Archive}
      title={t("settings.data.export.title")}
      status={t("settings.data.export.status")}
      action={
        <button type="button" onClick={() => setExporting(true)} className={rowButtonClass}>
          {t("settings.data.export.button")}
        </button>
      }
    >
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </Row>
  );
}

export function ImportRow() {
  const { t } = useTranslation();
  const [importing, setImporting] = useState(false);
  return (
    <Row
      icon={ArchiveRestore}
      title={t("settings.data.import.title")}
      status={t("settings.data.import.status")}
      action={
        <button type="button" onClick={() => setImporting(true)} className={rowButtonClass}>
          {t("settings.data.import.button")}
        </button>
      }
    >
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </Row>
  );
}

/** What was kept of files changed or deleted on her drives, a removed drive's too (writing to drives design §7): shown once there is a drive, a version or an entry in the record. */
export function DriveVersionsRow() {
  const { t } = useTranslation();
  const kept = useDriveVersions();
  const drives = useVaults().data?.some(isDrive);
  const shown = !!drives || !!kept.data?.versions.length;
  const record = useDriveRecord(drives === false && !!kept.data && !shown);
  if (!shown && !record.data?.pages[0]?.length) return null;
  return (
    <Row
      icon={History}
      title={t("drives.files.versions.title")}
      status={t("drives.files.versions.status", { days: kept.data?.days ?? 30 })}
      action={
        <button type="button" onClick={() => showDriveDialog({ kind: "versions" })} className={rowButtonClass}>
          {t("drives.files.versions.show")}
        </button>
      }
    />
  );
}

/** The primary admin can't: the server always needs one, and nobody else can be made it. */
export function DeleteAccountRow() {
  const { t } = useTranslation();
  const me = useSession((s) => s.user);
  const [asking, setAsking] = useState(false);
  if (!me) return null;
  const primary = me.role === "primary_admin";
  return (
    <Row
      icon={UserX}
      title={t("settings.data.delete.title")}
      danger
      status={primary ? t("settings.data.delete.primary") : t("settings.data.delete.status")}
      action={
        <button type="button" disabled={primary} onClick={() => setAsking(true)} className={dangerButtonClass}>
          {t("settings.data.delete.button")}
        </button>
      }
    >
      {asking && <DeleteAccountDialog username={me.username} onClose={() => setAsking(false)} />}
    </Row>
  );
}

/** Needs the password and the username typed out, so neither a stolen session nor a slip deletes the account. */
function DeleteAccountDialog({ username, onClose }: { username: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const me = useSession((s) => s.user);
  const queryClient = useQueryClient();
  const stepUp = useStepUp();
  const [typed, setTyped] = useState("");
  const [choice, setChoice] = useState<SharedVaultsChoice>(defaultSharedVaultsChoice);
  const vaults = useVaults();
  // Her own vaults with an active member: the ones the server asks about. A vault shared with nobody isn't one.
  const shared = (vaults.data ?? []).filter((v) => v.owner == null && Number(v.members ?? 0) > 0);
  const remove = useMutation({
    mutationFn: () => call(api.POST("/api/account/delete", { body: { ...stepUp.body, confirm: username, ...(shared.length > 0 && { sharedVaults: choice }) } })),
    onSuccess: async () => {
      stepUp.setValue("");
      queryClient.clear();
      useEditor.getState().reset();
      await forgetLastNote(me?.id);
      useSession.getState().end(t("settings.data.delete.deleted"), "wipe");
    },
  });
  const ready = !remove.isPending && !vaults.isPending && stepUp.filled && repeats(typed, username);

  return (
    <RowDialog title={t("settings.data.delete.ask")} alert onSubmit={() => ready && remove.mutate()} onClose={remove.isPending ? undefined : onClose} busy={remove.isPending}>
      <p className="text-text-body">
        {t("settings.data.delete.explain")}
      </p>
      {shared.length > 0 && (
        <SharedVaultsChoiceField
          legend={t("settings.data.delete.shared")}
          count={shared.length}
          intro={
            <Trans
              i18nKey="settings.data.delete.sharedIntro"
              count={shared.length}
              values={{ names: shared.map((v) => v.name).join(", ") }}
              components={{ b: <b className="text-text" /> }}
            />
          }
          value={choice}
          onChange={setChoice}
        />
      )}
      <StepUpField stepUp={stepUp} passwordLabel={t("settings.currentPassword")} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-confirm`} className={labelClass}>
          <Trans i18nKey="settings.data.delete.typeToConfirm" values={{ username }} components={{ name: <span className="normal-case" /> }} />
        </label>
        <input
          id={`${id}-confirm`}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={inputClass}
        />
      </div>
      {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
      <div className="flex gap-3">
        <button type="button" disabled={remove.isPending} onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
          {t("common.cancel")}
        </button>
        <button type="submit" disabled={!ready} className={`${dangerButtonClass} flex-1`}>
          {t("settings.data.delete.confirm")}
        </button>
      </div>
    </RowDialog>
  );
}
