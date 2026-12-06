// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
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
import { useEditor } from "../state/editor";
import { useLeaveGoneVault } from "./openInPane";

const count = (n: number | undefined, one: string, many: string) => (n === undefined ? `… ${many}` : `${n} ${n === 1 ? one : many}`);

/** The notes and the other files of a vault's tree, its folders' markers aside (the tree lists none). */
function filesOf(root: TreeFolder): { notes: number; files: number } {
  const own = root.notes.reduce((n, f) => (f.kind === "note" ? { ...n, notes: n.notes + 1 } : { ...n, files: n.files + 1 }), { notes: 0, files: 0 });
  return root.folders.map(filesOf).reduce((a, b) => ({ notes: a.notes + b.notes, files: a.files + b.files }), own);
}

/** "Ada, Bob and Cy": the members' names as a sentence reads them. */
const names = (labels: string[]) => (labels.length < 2 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`);

/**
 * "Delete <vault> forever?" (UX package spec §5): what goes with it, counted, and who loses access; a way to export it
 * first; its name typed exactly, then the password, right before the button. Cancel has the focus at first. From
 * Settings and from the vault's menu. Away from the vault afterwards, if one of its notes was open: in the split view
 * the other pane stays.
 */
export default function DeleteVaultDialog({ vault, onClose }: { vault: string; onClose(): void }) {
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
      leaveGone(vault, `${vault} was deleted.`);
      // Nothing of the vault stays in the caches: its tree, and every note, link and history read from it.
      queryClient.removeQueries({ predicate: (q) => q.queryKey.some((k) => typeof k === "string" && (k === vault || k.startsWith(`/${vault}/`))) });
      await Promise.all(["vaults", "keys", "search", "changes"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      onClose();
    },
  });

  // The way back to the question once the ZIP is on its way, or not wanted after all.
  if (exporting) return <ExportConfirm title={`Export ${vault}?`} href={exportUrl([vault])} onClose={() => setExporting(false)} />;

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
          <span className="min-w-0">Delete {vault} forever?</span>
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          The vault goes for good, with every note in it, their history, the trash and the checkpoints. Nobody can bring it back. An API key that had only this
          vault is revoked.
        </p>
        <div role="group" aria-label="What goes with it" className="flex flex-col gap-1 rounded-[10px] border border-danger/50 bg-surface px-3 py-2 text-[0.875rem]">
          <p className="text-text">
            {[
              count(files?.notes, "note", "notes"),
              count(files?.files, "file", "files"),
              `${trash.data ? trash.data.notes.length : "…"} in trash`,
              count(checkpoints.data?.checkpoints.length, "checkpoint", "checkpoints"),
            ].join(" · ")}
          </p>
          {members.length > 0 && (
            <p className="text-text-body">
              {names(members)} {members.length === 1 ? "loses" : "lose"} access ({count(members.length, "member", "members")}).
            </p>
          )}
        </div>
        <p className="text-[0.875rem] text-text-body">
          Want a copy first?{" "}
          <button type="button" onClick={() => setExporting(true)} className="font-medium text-accent-text underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent">
            Export as ZIP…
          </button>
        </p>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-word`} className="text-[0.875rem] text-text-body">
            Type <code className="rounded-[6px] bg-surface px-1.5 py-0.5 font-mono text-[0.8125rem] text-text">{vault}</code> to confirm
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
            {matches && <Check size={20} aria-label="Matches" className="absolute top-1/2 right-3 -translate-y-1/2 text-success" />}
          </div>
        </div>
        <PasswordField label="Your password" value={password} onChange={setPassword} autoComplete="current-password" />
        {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" data-autofocus onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            Cancel
          </button>
          <button type="submit" disabled={!ready || remove.isPending} className={`${dangerButtonClass} flex-1 break-words`}>
            Delete {vault}
          </button>
        </div>
      </form>
    </div>
  );
}
