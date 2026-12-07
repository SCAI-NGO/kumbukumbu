// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useCheckpoints, useTrash } from "../api/history";
import { useTree, type TreeFolder, type VaultView } from "../api/notes";
import { useVaultAccess } from "../api/sharing";
import { dangerButtonClass, FormError, inputClass, secondaryButtonClass } from "../components/form";
import { PasswordField } from "../components/PasswordField";
import { exportUrl } from "../data/exportUrl";
import ExportConfirm from "../data/ExportConfirm";
import { useDialog } from "../hooks/useDialog";
import { formatLocale, i18n } from "../i18n/i18n";
import { useEditor } from "../state/editor";
import { useLeaveGoneVault } from "./openInPane";

/** A count while it is read is "…"; NaN takes every language's general plural form. */
const count = (n: number | undefined, what: "notes" | "files" | "checkpoints" | "members") =>
  i18n.t(`shell.deleteVault.${what}`, { count: n ?? NaN, n: n === undefined ? "…" : n.toLocaleString(formatLocale()) });

/** The notes and the other files of a vault's tree, its folders' markers aside (the tree lists none). */
function filesOf(root: TreeFolder): { notes: number; files: number } {
  const own = root.notes.reduce((n, f) => (f.kind === "note" ? { ...n, notes: n.notes + 1 } : { ...n, files: n.files + 1 }), { notes: 0, files: 0 });
  return root.folders.map(filesOf).reduce((a, b) => ({ notes: a.notes + b.notes, files: a.files + b.files }), own);
}

/** "Ada, Bob and Cy": the members' names as a sentence reads them. */
const names = (labels: string[]) => new Intl.ListFormat(formatLocale(), { type: "conjunction" }).format(labels);

/**
 * "Delete <vault> forever?" (UX package spec §5): what goes with it, counted, and who loses access; a way to export it
 * first; its name typed exactly, then the password, right before the button. Cancel has the focus at first. From
 * Settings and from the vault's menu. Away from the vault afterwards, if one of its notes was open: in the split view
 * the other pane stays.
 */
export default function DeleteVaultDialog({ vault, onClose }: { vault: string; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const queryClient = useQueryClient();
  const leaveGone = useLeaveGoneVault();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const [typed, setTyped] = useState("");
  // Read through the closure, not passed as the mutation's variables, which the mutation cache would keep.
  const [password, setPassword] = useState("");
  const [exporting, setExporting] = useState(false);
  const tree = useTree(vault);
  const trash = useTrash(vault);
  const checkpoints = useCheckpoints(vault);
  const access = useVaultAccess(vault);
  const remove = useMutation({
    mutationFn: () => call(api.POST("/api/vaults/{vault}/delete", { params: { path: { vault } }, body: { password, confirm: vault } })),
    onSuccess: async () => {
      // Out of the list at once: the shell, finding no vault chosen, picks the first one it lists.
      queryClient.setQueryData<VaultView[]>(["vaults"], (list) => list?.filter((v) => v.name !== vault));
      useEditor.getState().forgetVault(vault);
      leaveGone(vault, t("shell.deleteVault.deleted", { vault }));
      // Nothing of the vault stays in the caches: its tree, and every note, link and history read from it.
      queryClient.removeQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === "string" && (k === vault || k.startsWith(`/${vault}/`))) });
      await Promise.all(["vaults", "keys", "search", "changes"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      onClose();
    },
  });

  // The way back to the question once the ZIP is on its way, or not wanted after all.
  if (exporting) return <ExportConfirm title={t("shell.vaultMenu.exportTitle", { vault })} href={exportUrl([vault])} onClose={() => setExporting(false)} />;

  // Case counts: the name as it is, character for character. Red once what is typed can't become it.
  const matches = typed === vault;
  const astray = typed !== "" && !vault.startsWith(typed);
  const ready = matches && password !== "";
  const files = tree.data ? filesOf(tree.data.root) : undefined;
  const members = (access.data?.members ?? []).filter((m) => m.status === "active").map((m) => m.label);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) remove.mutate();
        }}
        className="flex w-full max-w-md flex-col gap-4 rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="flex items-start gap-2 text-lg font-bold break-words text-text">
          <TriangleAlert size={22} aria-hidden className="mt-0.5 flex-none text-danger" />
          <span className="min-w-0">{t("shell.deleteVault.title", { vault })}</span>
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {t("shell.deleteVault.text")}
        </p>
        <div role="group" aria-label={t("shell.deleteVault.whatGoes")} className="flex flex-col gap-1 rounded-[10px] border border-danger/50 bg-surface px-3 py-2 text-[0.875rem]">
          <p className="text-text">
            {[
              count(files?.notes, "notes"),
              count(files?.files, "files"),
              t("shell.deleteVault.inTrash", { n: trash.data ? trash.data.notes.length.toLocaleString(formatLocale()) : "…" }),
              count(checkpoints.data?.checkpoints.length, "checkpoints"),
            ].join(" · ")}
          </p>
          {members.length > 0 && (
            <p className="text-text-body">
              {t("shell.deleteVault.loseAccess", { count: members.length, names: names(members), members: count(members.length, "members") })}
            </p>
          )}
        </div>
        <p className="text-[0.875rem] text-text-body">
          {t("shell.deleteVault.copyFirst")}{" "}
          <button type="button" onClick={() => setExporting(true)} className="font-medium text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            {t("commands.vault.export")}
          </button>
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-word`} className="text-[0.875rem] text-text-body">
            <Trans i18nKey="shell.deleteVault.typeToConfirm" values={{ vault }} components={{ code: <code className="rounded-[6px] bg-surface px-1.5 py-0.5 font-mono text-[0.8125rem] text-text" /> }} />
          </label>
          <div className="relative">
            <input
              id={`${id}-word`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              aria-invalid={astray || undefined}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={`${inputClass} pr-10 ${astray ? "border-danger focus:border-danger" : ""}`}
            />
            {matches && <Check size={20} aria-label={t("shell.deleteVault.matches")} className="absolute top-1/2 right-3 -translate-y-1/2 text-success" />}
          </div>
        </div>
        <PasswordField label={t("shell.deleteVault.password")} value={password} onChange={setPassword} autoComplete="current-password" />
        {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={!ready || remove.isPending} className={`${dangerButtonClass} flex-1 break-words`}>
            {t("shell.deleteVault.submit", { vault })}
          </button>
        </div>
      </form>
    </div>
  );
}
