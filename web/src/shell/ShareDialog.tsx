// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { roles, type Role } from "../api/sharing";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass, TextField } from "../components/form";
import { CopyButton } from "../components/shownOnce";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { maintainClass, segmentClass } from "../routes/accessForm";
import { maintainSentence } from "../routes/rights";
import { StepUpField, useStepUp } from "../twoFactor/stepUp";

// Write implies read (UX package spec §0.10).
/** The primary button, neutral grey while it can't be pressed rather than a dimmed accent (UX package spec §6). */
const createClass = primaryButtonClass.replace("disabled:opacity-40", "disabled:bg-raised disabled:text-dim");

/** How long the link lasts: the server takes 1 to 30 days. */
const expiries = [1, 7, 14, 30];

/**
 * The owner invites someone to her vault (collab design §4.1, §10.1): her name for the person, the role, how long the
 * link lasts, whether she confirms whoever opens it, and her password. The link comes back once and lives in this
 * component's state only: closed, it is gone, here and in the caches; a new link takes a new invitation.
 */
export default function ShareDialog({ vault, onClose }: { vault: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const [label, setLabel] = useState("");
  // Write is enough for most; maintain is chosen deliberately (collab concept §7).
  const [role, setRole] = useState<Role>("write");
  const [days, setDays] = useState(7);
  const [confirm, setConfirm] = useState(false);
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const stepUp = useStepUp();
  // The password is asked in a step of its own: Bitwarden filled the text field beside it with the username in spite
  // of data-bwignore, which silently changes who the invitation is for.
  const [asking, setAsking] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  // Zotero annotations and notes tagged private leave the vault the moment it is shared (Zotero items design §6).
  const zoteroPrivate = useQuery({
    queryKey: ["zotero-private", vault],
    queryFn: () => call(api.GET("/api/zotero/private", { params: { query: { vault } } })),
    select: (v) => Number(v.count) > 0,
  }).data;

  const create = useMutation({
    mutationFn: () => call(api.POST("/api/vaults/{vault}/invitations", { params: { path: { vault } }, body: { ...stepUp.body, label: label.trim(), role, expiresInDays: days, confirm } })),
    // The answer carries the link: it goes to this component's state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (created) => {
      stepUp.setValue("");
      setLink(created.link);
      create.reset();
      void queryClient.invalidateQueries({ queryKey: ["vault-access", vault] });
      void queryClient.invalidateQueries({ queryKey: ["vaults"] });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!asking) {
      if (label.trim() !== "") setAsking(true);
    } else if (stepUp.filled && !create.isPending) create.mutate();
  };

  return (
    <div className="absolute inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
          {t("shell.share.title")}
        </h2>
        {link ? (
          <>
            <p className="text-text-body">
              {t(confirm ? "shell.share.shownOnceAsks" : "shell.share.shownOnce")}
            </p>
            <div className="flex flex-col gap-1.5">
              <p className={labelClass}>{t("shell.share.link")}</p>
              <pre
                aria-label={t("shell.share.link")}
                className="rounded-[12px] border border-line bg-surface-2 p-4 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap text-text select-all"
              >
                {link}
              </pre>
              <CopyButton value={link} label={t("shell.share.copyLink")} className={secondaryButtonClass} onResult={(ok) => setCopyFailed(!ok)} />
            </div>
            {copyFailed && (
              <p aria-live="polite" className="text-sm text-text">
                {t("shell.share.copyFailed")}
              </p>
            )}
            <button type="button" onClick={onClose} className={primaryButtonClass}>
              {t("common.done")}
            </button>
          </>
        ) : asking ? (
          <form onSubmit={submit} className="flex flex-col gap-4" aria-busy={create.isPending}>
            <p className="text-text-body">
              <Trans i18nKey="shell.share.confirmLead" values={{ label: label.trim(), vault, role: t(`shell.share.role.${role}`) }} components={{ em: <em /> }} />
            </p>
            <StepUpField stepUp={stepUp} passwordLabel={t("shell.deleteVault.password")} />
            {create.isError && <FormError>{errorText(create.error)}</FormError>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  stepUp.setValue("");
                  create.reset();
                  setAsking(false);
                }}
                className={secondaryButtonClass}
              >
                {t("common.back")}
              </button>
              <button type="submit" disabled={!stepUp.filled || create.isPending} className={createClass}>
                {t("shell.share.create")}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <TextField label={t("shell.share.whoFor")} value={label} onChange={setLabel} autoComplete="off" ignoreManagers />
            <p className="-mt-2 text-sm text-muted">{t("shell.share.whoForNote")}</p>

            <fieldset className="flex min-w-0 flex-col gap-1">
              <legend className={`${labelClass} mb-1`}>{t("shell.share.roleLegend")}</legend>
              <div className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
                {roles.map((r) => (
                  <label key={r} className={r === "maintain" ? maintainClass : segmentClass}>
                    <input type="radio" name={`${id}-role`} value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />
                    {t(`shell.share.role.${r}`)}
                  </label>
                ))}
              </div>
              {role === "maintain" && <p className="text-sm text-warning">{maintainSentence}</p>}
            </fieldset>

            <fieldset className="flex min-w-0 flex-col gap-1">
              <legend className={`${labelClass} mb-1`}>{t("shell.share.expires")}</legend>
              <div className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
                {expiries.map((d) => (
                  <label key={d} className={segmentClass}>
                    <input type="radio" name={`${id}-expiry`} value={d} checked={days === d} onChange={() => setDays(d)} className="sr-only" />
                    {t("shell.share.days", { count: d, n: d.toLocaleString(formatLocale()) })}
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-text">
              <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} className="mt-0.5 size-5 shrink-0 accent-accent" />
              <span>
                {t("shell.share.confirm")}
                <span className="block text-sm text-muted">{t("shell.share.confirmNote")}</span>
              </span>
            </label>

            <p className="text-sm text-text-body">
              <Trans i18nKey="shell.share.writeNote" components={{ em: <em /> }} />
            </p>
            <p className="text-sm text-text-body">{t("shell.share.newMembers")}</p>
            {zoteroPrivate && <p className="text-sm text-text-body">{t("shell.share.zoteroPrivate")}</p>}

            <div className="flex gap-2">
              <button type="button" onClick={onClose} className={secondaryButtonClass}>
                {t("common.cancel")}
              </button>
              <button type="submit" disabled={label.trim() === ""} className={createClass}>
                {t("common.continue")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
