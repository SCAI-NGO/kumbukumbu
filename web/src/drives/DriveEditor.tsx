// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router-dom";
import { HttpError } from "../api/client";
import { driveErrorText } from "../api/drives";
import { vaultOf } from "../api/paths";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { StatusPill } from "../components/list/ListRow";
import { CopyButton, LeaveDialog } from "../components/shownOnce";
import { useDialog } from "../hooks/useDialog";
import CodeMirrorSource from "../note/CodeMirrorSource";
import { lineDiff } from "../note/lineDiff";
import type { SourceArea } from "../note/sourceArea";
import { DiffColumn } from "../shell/CompareVersions";
import { useSession } from "../state/session";
import { nameOf, readDriveText, saveDriveText, useDriveDialog, useRefreshDrive, type DriveDraft } from "./files";

const noAttributes = {};

/**
 * A drive's Markdown file to change (writing to drives design §9), apart from the note editor, whose text saves itself:
 * here each save goes to other people's devices and leaves a kept version, so it is a button. The file is read from its
 * server as this opens, and saved only over that very version: with someone else's in its place, her text stays here,
 * to compare and to copy, and nothing is overwritten. What isn't saved is in `useDriveDialog` and marked beside the
 * title; leaving asks whether to save it, to discard it, or to stay.
 */
export default function DriveEditor({ path, draft, onClose }: { path: string; draft: DriveDraft | null; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const drive = vaultOf(path);
  const name = nameOf(path);
  const area = useRef<SourceArea>(null);
  const refresh = useRefreshDrive();
  const [opening] = useState(() => useDriveDialog.getState().opening);
  const keep = useDriveDialog((s) => s.keep);
  const [asking, setAsking] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const read = useQuery({ queryKey: ["drive-text", path], queryFn: () => readDriveText(path), enabled: !draft, retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false });
  useEffect(() => {
    const file = read.data;
    if (!draft && file) keep(opening, () => ({ base: file.text, text: file.text, version: file.version }));
  }, [draft, read.data, keep, opening]);

  const save = useMutation({
    mutationFn: (d: DriveDraft) => saveDriveText(path, d.text, d.version),
    // Closed meanwhile, and perhaps opened again, this answer says nothing of the text there (`opening`). What she typed since
    // stays unsaved. Without a version the next save is refused as changed, and overwrites nothing.
    onSuccess: (answer, sent) => keep(opening, (now) => ({ base: sent.text, text: now?.text ?? sent.text, version: answer.version ?? sent.version })),
    // Not saved, so not left either: she sees why, with her text.
    onError: () => stay(),
    // A failed one too: what became of it is for the server to say.
    onSettled: () => refresh(drive),
  });
  const changed = save.error instanceof HttpError && save.error.code === "changed";
  // Made or not, nobody knows: a second try could only say that the file has changed. She looks and compares instead.
  const unknown = save.error instanceof HttpError && save.error.code === "unknown";
  const stuck = changed || unknown;
  const dirty = !!draft && draft.text !== draft.base;
  const submit = () => {
    if (!draft || !dirty || save.isPending || stuck) return;
    save.mutate(draft);
  };

  const theirs = useQuery({ queryKey: ["drive-text-now", path], queryFn: () => readDriveText(path), enabled: comparing, retry: false, gcTime: 0, staleTime: 0 });
  const lines = theirs.data && draft ? lineDiff(theirs.data.text, draft.text) : undefined;

  // Not once this is closed from outside (a discreet drive hidden, the session gone), whose navigation must go on.
  const held = () => dirty && useDriveDialog.getState().open?.kind === "edit" && !!useSession.getState().user;
  const blocker = useBlocker(held);

  const stay = () => {
    setAsking(false);
    blocker.reset?.();
  };
  const goOn = () => {
    onClose();
    blocker.proceed?.();
  };
  const leaving = asking || blocker.state === "blocked";
  // Saved from the question, or by a save that was under way when it came: nothing is left to ask.
  const saved = leaving && !dirty && !save.isPending;
  useEffect(() => {
    if (saved) goOn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  // While it is being saved there is nothing to decide yet.
  const leave = () => (save.isPending ? undefined : dirty ? setAsking(true) : onClose());
  const dialog = useDialog<HTMLDivElement>(leave, undefined, { asks: true });
  const ready = draft !== null;
  useEffect(() => {
    if (ready) area.current?.focus();
  }, [ready]);

  return createPortal(
    <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby={id} className="fixed inset-0 z-50 flex flex-col gap-3 bg-bg px-4 pt-[max(12px,env(safe-area-inset-top))] pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-1">
        <h2 id={id} className="min-w-0 text-lg font-bold break-words text-text">
          {t("drives.files.edit.title", { name, drive })}
        </h2>
        <span role="status">{dirty && <StatusPill label={`● ${t("drives.files.edit.unsaved")}`} tone="warn" />}</span>
      </div>
      {read.isError && !draft && <FormError>{driveErrorText(read.error)}</FormError>}
      {read.isPending && !draft && <p className="flex-1 text-muted">{t("drives.files.reading")}</p>}
      {draft && (
        <CodeMirrorSource
          area={area}
          value={draft.text}
          label={t("note.editor.source")}
          attributes={noAttributes}
          on={{
            change: (text) => keep(opening, (now) => ({ ...(now ?? draft), text })),
            select: () => {},
            keyDown: (e) => {
              if (e.key.toLowerCase() !== "s" || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
              e.preventDefault();
              submit();
            },
            paste: () => {},
            scroll: () => {},
            blur: () => {},
          }}
          className="min-h-0 w-full flex-1 rounded-[10px] border border-line font-mono text-(length:--write-size) pointer-coarse:text-[max(var(--write-size),16px)]"
        />
      )}
      {save.isError && !stuck && <FormError>{driveErrorText(save.error)}</FormError>}
      {stuck && draft && (
        <div role="alert" className="flex max-h-[45vh] flex-none flex-col gap-3 overflow-y-auto rounded-[10px] border border-line bg-surface-2 px-3 py-2.5 text-text">
          <p>{changed ? t("drives.files.edit.changed") : driveErrorText(save.error)}</p>
          <div className="flex flex-wrap gap-2.5">
            <button type="button" aria-expanded={comparing} onClick={() => setComparing(!comparing)} className={secondaryButtonClass}>
              {t("drives.files.edit.compare")}
            </button>
            <CopyButton value={draft.text} label={t("drives.files.edit.copy")} className={secondaryButtonClass} onResult={(copied) => setCopyFailed(!copied)} />
          </div>
          {copyFailed && <p>{t("drives.files.edit.copyFailed")}</p>}
          {comparing &&
            (theirs.isError ? (
              <p>{driveErrorText(theirs.error)}</p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <DiffColumn label={t("drives.files.edit.theirs")} message={null} lines={lines?.filter((l) => l.kind !== "added")} />
                <DiffColumn label={t("drives.files.edit.mine")} message={null} lines={lines?.filter((l) => l.kind !== "removed")} />
              </div>
            ))}
        </div>
      )}
      <div className="flex flex-none flex-wrap items-center gap-3">
        <p role="status" className="min-w-0 flex-1 basis-48 text-[0.875rem] text-muted">
          {save.isPending ? t("drives.files.edit.saving") : !dirty && save.isSuccess ? t("drives.files.edit.saved") : ""}
        </p>
        <button type="button" onClick={leave} disabled={save.isPending} className={secondaryButtonClass}>
          {t("common.close")}
        </button>
        <button type="button" onClick={submit} disabled={!dirty || save.isPending || stuck} className={primaryButtonClass.replace("w-full", "w-auto")}>
          {t("drives.files.edit.save", { drive })}
        </button>
      </div>
      {leaving && !saved && (
        <LeaveDialog
          id={`${id}-leave`}
          title={t("drives.files.edit.unsaved")}
          text={t("drives.files.edit.leaveText", { name })}
          leaveLabel={t("drives.files.edit.discard")}
          stayLabel={t("common.cancel")}
          save={stuck ? undefined : { label: save.isPending ? t("drives.files.edit.saving") : t("common.save"), busy: save.isPending, run: submit }}
          onStay={stay}
          onLeave={goOn}
        />
      )}
    </div>,
    document.body,
  );
}
