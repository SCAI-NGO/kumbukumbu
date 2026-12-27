// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { driveErrorText, driveQueryKey, useDriveSettings, useDrivesAllowed, type DriveView } from "../api/drives";
import type { VaultView } from "../api/notes";
import { storageText } from "../api/storage";
import { dangerButtonClass, dangerGhostButtonClass, FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import ExportConfirm from "../data/ExportConfirm";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { useLeaveGoneVault } from "../shell/openInPane";
import { useEditor } from "../state/editor";
import { StepUpField, useStepUp } from "../twoFactor/stepUp";
import { Field } from "./AddDriveDialog";
import { driveVersionsZipUrl, useDriveVersions } from "./files";
import FolderPicker from "./FolderPicker";
import KeptVersions from "./KeptVersions";
import { SignInWaiting, useNextcloudSignIn } from "./signIn";

const number = (n: number | string) => Number(n).toLocaleString(formatLocale());

/** The frame every view of the settings shares: a dialog over the app, from the bottom on a phone. */
function Frame({ label, role = "dialog", onClose, children }: { label: string; role?: "dialog" | "alertdialog"; onClose(): void; children: ReactNode }) {
  const dialog = useDialog<HTMLDivElement>(onClose);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/55 sm:items-start sm:px-4 sm:py-12">
      <div
        ref={dialog}
        role={role}
        aria-modal="true"
        aria-label={label}
        className="flex w-full max-w-3xl flex-col gap-4 rounded-t-[16px] border border-line bg-surface p-5 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[14px] sm:p-6"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

/**
 * A drive's settings (WebDAV drives design §10), its owner's: the server, whom it signs in as (the password by its last
 * four characters), its folders, its index and how changes are checked; Change folders (the picker, with the current
 * picks), Replace password (or Sign in again, for a drive signed in with Nextcloud) and Remove drive. Removing asks for
 * her password, as deleting a vault does, and says afterwards what became of the app password on the server (§8).
 * `removing` opens at that question, as the vault menu's Delete does.
 */
export default function DriveSettings({ vault, onClose, removing = false }: { vault: string; onClose(): void; removing?: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [view, setView] = useState<"settings" | "folders" | "remove" | "versions">(removing ? "remove" : "settings");
  const [notice, setNotice] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const drive = useDriveSettings(vault, removed === null);
  const saved = (next: DriveView) => queryClient.setQueryData(driveQueryKey(vault), next);

  if (removed !== null)
    return (
      <Frame label={vault} onClose={onClose}>
        <p role="status" className="text-text">
          {removed}
        </p>
        <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} self-end`}>
          {t("common.close")}
        </button>
      </Frame>
    );

  if (view === "versions") return <KeptVersions vault={vault} onClose={() => setView("settings")} />;

  if (view === "remove")
    return (
      <RemoveDrive
        vault={vault}
        // Unknown until the settings are in, so the sentence about the app password waits for them; a drive whose settings
        // can't be read is still removable, and is told only the neutral sentence.
        signedIn={drive.data?.signedInWithNextcloud}
        ready={drive.data !== undefined || drive.isError}
        onCancel={removing ? onClose : () => setView("settings")}
        onRemoved={setRemoved}
      />
    );

  return (
    <Frame label={vault} onClose={onClose}>
      {view === "folders" && drive.data ? (
        <FolderPicker
          target={{ vault }}
          host={new URL(drive.data.address).host}
          picks={drive.data.picks}
          onCancel={() => setView("settings")}
          onFinish={async (picks) => {
            saved(await call(api.PUT("/api/drives/{vault}/picks", { params: { path: { vault } }, body: { picks } })));
            setView("settings");
          }}
        />
      ) : (
        <>
          <h2 className="text-[1.375rem] font-bold break-words text-text">{vault}</h2>
          {drive.isError && <FormError>{driveErrorText(drive.error)}</FormError>}
          {drive.data && (
            <Settings vault={vault} drive={drive.data} notice={notice} onNotice={setNotice} onSaved={saved} onChangeFolders={() => setView("folders")} onRemove={() => setView("remove")} onVersions={() => setView("versions")} />
          )}
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} self-end`}>
            {t("common.close")}
          </button>
        </>
      )}
    </Frame>
  );
}

function Settings({
  vault,
  drive,
  notice,
  onNotice,
  onSaved,
  onChangeFolders,
  onRemove,
  onVersions,
}: {
  vault: string;
  drive: DriveView;
  notice: string | null;
  onNotice(notice: string | null): void;
  onSaved(drive: DriveView): void;
  onChangeFolders(): void;
  onRemove(): void;
  onVersions(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  // Where her admin has taken drives away, the drive stays readable and its folders stay as they are (design §3.1).
  const allowed = useDrivesAllowed().data === true;
  const [replacing, setReplacing] = useState(false);
  const [password, setPassword] = useState("");
  const replace = useMutation({
    mutationFn: () => call(api.PUT("/api/drives/{vault}/password", { params: { path: { vault } }, body: { password } })),
    onSuccess: (next) => {
      onSaved(next);
      setReplacing(false);
      setPassword("");
      onNotice(t("drives.settings.replaced"));
    },
  });
  const allow = useMutation({
    mutationFn: (on: boolean) => call(api.PUT("/api/drives/{vault}/writing", { params: { path: { vault } }, body: { allow: on } })),
    onSuccess: onSaved,
  });
  const letAgents = useMutation({
    mutationFn: (on: boolean) => call(api.PUT("/api/drives/{vault}/agents", { params: { path: { vault } }, body: { allow: on } })),
    onSuccess: (next) => {
      onSaved(next);
      // The rights table says which drives agents can read.
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
  });
  const writing = drive.writing;
  const signIn = useNextcloudSignIn(() => {
    onNotice(t("drives.settings.signedInAgain"));
    void queryClient.invalidateQueries({ queryKey: driveQueryKey(vault) });
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    replace.mutate();
  };

  const rows: [string, ReactNode][] = [
    [t("drives.settings.server"), <span className="break-all">{drive.address}</span>],
    [
      t("drives.settings.signedInAs"),
      drive.signedInWithNextcloud
        ? t("drives.settings.nextcloud", { username: drive.username })
        : drive.passwordEnd
          ? t("drives.settings.password", { username: drive.username, end: drive.passwordEnd })
          : t("drives.settings.passwordShort", { username: drive.username }),
    ],
    [
      t("drives.settings.folders"),
      <span className="flex flex-col gap-1">
        <span className="break-words">{drive.picks.join(", ")}</span>
        {drive.missing.map((folder) => (
          <span key={folder} className="text-warning">
            {t("drives.settings.missing", { folder })}
          </span>
        ))}
      </span>,
    ],
    [
      t("drives.settings.index"),
      <span className="flex flex-col gap-1">
        <span>{t("drives.settings.indexed", { files: number(drive.indexed), size: storageText(Number(drive.indexBytes)) })}</span>
        {drive.indexing && <span className="text-muted">{t("drives.settings.indexing", { done: number(drive.indexing.done), total: number(drive.indexing.total) })}</span>}
        {drive.status === "out-of-space" && <span className="text-warning">{t("drives.settings.outOfSpace")}</span>}
        {drive.status === "paused" && <span className="text-warning">{t("drives.settings.paused")}</span>}
      </span>,
    ],
    [t("drives.settings.changes"), t("drives.settings.checked")],
  ];

  return (
    <>
      {drive.status === "unauthorised" && <p className="text-warning">{t("drives.settings.unauthorised")}</p>}
      <dl className="grid grid-cols-1 gap-x-5 gap-y-1 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-y-2.5">
        {rows.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted max-sm:mt-2">{term}</dt>
            <dd className="text-text">{value}</dd>
          </div>
        ))}
      </dl>
      <section aria-labelledby={`${id}-agents`} className="flex flex-col gap-2 rounded-[10px] border border-line px-4 py-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <span id={`${id}-agents`} className="min-w-0 flex-1 font-medium text-text">
            {t("drives.agents.allow")}
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-labelledby={`${id}-agents`}
            aria-describedby={`${id}-agents-text`}
            checked={letAgents.isPending ? letAgents.variables : drive.agentsRead}
            disabled={letAgents.isPending}
            onChange={(e) => letAgents.mutate(e.target.checked)}
            className="size-5 flex-none accent-accent"
          />
        </label>
        <p id={`${id}-agents-text`} className="text-[0.875rem] text-text-body">
          {t("drives.agents.text")}
        </p>
        {letAgents.isError && <FormError>{driveErrorText(letAgents.error)}</FormError>}
      </section>
      <section aria-labelledby={`${id}-writing`} className="flex flex-col gap-2 rounded-[10px] border border-line px-4 py-3">
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <span id={`${id}-writing`} className="min-w-0 flex-1 font-medium text-text">
            {t("drives.writing.allow")}
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-labelledby={`${id}-writing`}
            aria-describedby={`${id}-writing-text`}
            // While the server is checked, what was asked for.
            checked={allow.isPending ? allow.variables : writing.allowed}
            // Off can always be said; on only where the admin allows it.
            disabled={allow.isPending || (!writing.available && !writing.allowed)}
            onChange={(e) => allow.mutate(e.target.checked)}
            className="size-5 flex-none accent-accent"
          />
        </label>
        <p id={`${id}-writing-text`} className="text-[0.875rem] text-text-body">
          {t(writing.available ? "drives.writing.text" : "drives.writing.adminOff")}
        </p>
        {allow.isPending && allow.variables && (
          <p role="status" className="text-[0.875rem] text-muted">
            {t("drives.writing.checking")}
          </p>
        )}
        {allow.isError && <FormError>{driveErrorText(allow.error)}</FormError>}
        {writing.failed && !allow.isPending && (
          <p role="status" className="text-[0.875rem] text-warning">
            {writing.failed}
          </p>
        )}
        {writing.left.length > 0 && (
          <div className="text-[0.875rem] text-warning">
            <p>{t("drives.writing.left")}</p>
            <ul>
              {writing.left.map((file) => (
                <li key={file} className="font-mono text-[0.8125rem] [overflow-wrap:anywhere]">
                  {file}
                </li>
              ))}
            </ul>
          </div>
        )}
        <button type="button" onClick={onVersions} className={`${secondaryButtonClass} self-start`}>
          {t("drives.writing.versions")}
        </button>
      </section>
      {notice && (
        <p role="status" className="text-success">
          {notice}
        </p>
      )}
      {signIn.waiting && <SignInWaiting loginUrl={signIn.waiting.loginUrl} onCancel={signIn.cancel} />}
      {signIn.error != null && <FormError>{driveErrorText(signIn.error)}</FormError>}
      {replacing && (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-[10px] border border-line px-4 py-3">
          <Field id={`${id}-password`} label={t("drives.settings.newPassword")} value={password} onChange={setPassword} type="password" first />
          {replace.isError && <FormError>{driveErrorText(replace.error)}</FormError>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={!password || replace.isPending} className={primaryButtonClass.replace("w-full", "w-auto")}>
              {t("drives.settings.savePassword")}
            </button>
            <button type="button" onClick={() => setReplacing(false)} className={secondaryButtonClass}>
              {t("common.cancel")}
            </button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap gap-3">
        {allowed && (
          <button type="button" onClick={onChangeFolders} className={primaryButtonClass.replace("w-full", "w-auto")}>
            {t("drives.settings.changeFolders")}
          </button>
        )}
        {drive.signedInWithNextcloud ? (
          <button
            type="button"
            disabled={!!signIn.waiting || signIn.starting}
            onClick={() => {
              onNotice(null);
              void signIn.start(() => call(api.POST("/api/drives/{vault}/nextcloud", { params: { path: { vault } } })));
            }}
            className={secondaryButtonClass}
          >
            {t("drives.settings.signInAgain")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              onNotice(null);
              setReplacing(true);
            }}
            className={secondaryButtonClass}
          >
            {t("drives.settings.replacePassword")}
          </button>
        )}
        <button type="button" onClick={onRemove} className={dangerGhostButtonClass}>
          {t("drives.settings.remove")}
        </button>
      </div>
      <p className="text-[0.875rem] text-muted">{t(drive.signedInWithNextcloud ? "drives.settings.removeNoteSignedIn" : "drives.settings.removeNote")}</p>
    </>
  );
}

/**
 * Remove drive (§8): its index, its listing and the sealed password go; on the server nothing changes, but for the app
 * password a sign-in made, which the server revokes. Afterwards the sentence of what happened: revoked, or where to
 * revoke it by hand when the server couldn't be reached.
 */
function RemoveDrive({
  vault,
  signedIn,
  ready,
  onCancel,
  onRemoved,
}: {
  vault: string;
  signedIn: boolean | undefined;
  ready: boolean;
  onCancel(): void;
  onRemoved(sentence: string): void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const leaveGone = useLeaveGoneVault();
  const stepUp = useStepUp();
  const remove = useMutation({
    mutationFn: () => call(api.POST("/api/vaults/{vault}/delete", { params: { path: { vault } }, body: { ...stepUp.body, confirm: vault } })),
    onSuccess: async (answer) => {
      const revoked = !!answer && "revoked" in answer && answer.revoked;
      const sentence = t(revoked ? "drives.remove.revoked" : signedIn === false ? "drives.remove.removed" : "drives.remove.notRevoked", { vault });
      onRemoved(sentence);
      // As the deletion of any vault: out of the list at once, and nothing of it left in the caches.
      queryClient.setQueryData<VaultView[]>(["vaults"], (list) => list?.filter((v) => v.name !== vault));
      useEditor.getState().forgetVault(vault);
      leaveGone(vault, sentence);
      queryClient.removeQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === "string" && (k === vault || k.startsWith(`/${vault}/`))) });
      await Promise.all(["vaults", "keys", "search", "changes"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (stepUp.filled) remove.mutate();
  };
  // Hers and not the drive's, they outlive it (writing to drives design §7); how to have them now is said before it goes.
  const versions = useDriveVersions();
  const kept = versions.data?.versions.filter((v) => v.vault === vault).length ?? 0;
  const [zipping, setZipping] = useState(false);
  if (zipping) return <ExportConfirm title={t("drives.files.versions.zipTitle")} href={driveVersionsZipUrl(vault)} onClose={() => setZipping(false)} />;
  return (
    <Frame label={t("drives.remove.title", { vault })} role="alertdialog" onClose={onCancel}>
      <form onSubmit={submit} className="flex max-w-md flex-col gap-4">
        <h2 className="text-lg font-bold break-words text-text">{t("drives.remove.title", { vault })}</h2>
        <p className="text-text-body">
          {t("drives.remove.text")}
          {signedIn !== undefined && <> {t(signedIn ? "drives.remove.signedIn" : "drives.remove.typed")}</>}
        </p>
        {kept > 0 && (
          <div className="flex flex-col items-start gap-2 rounded-[10px] border border-line p-3">
            <p className="text-text-body">{t("drives.remove.kept", { n: kept })}</p>
            <button type="button" onClick={() => setZipping(true)} className={secondaryButtonClass}>
              {t("drives.files.versions.zip")}
            </button>
          </div>
        )}
        {versions.isError && <FormError>{driveErrorText(versions.error)}</FormError>}
        <StepUpField stepUp={stepUp} passwordLabel={t("drives.remove.password")} />
        {remove.isError && <FormError>{driveErrorText(remove.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onCancel} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={!ready || versions.isPending || !stepUp.filled || remove.isPending} className={`${dangerButtonClass} flex-1 break-words`}>
            {t("drives.remove.submit", { vault })}
          </button>
        </div>
      </form>
    </Frame>
  );
}
