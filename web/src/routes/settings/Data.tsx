// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Archive, ArchiveRestore, UserX } from "lucide-react";
import { useId, useState } from "react";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { useVaults } from "../../api/notes";
import { repeats } from "../../components/ConfirmTyped";
import SharedVaultsChoiceField, { defaultSharedVaultsChoice, type SharedVaultsChoice } from "../../components/SharedVaultsChoice";
import { dangerButtonClass, FormError, inputClass, labelClass, secondaryButtonClass } from "../../components/form";
import { PasswordField } from "../../components/PasswordField";
import ExportDialog from "../../data/ExportDialog";
import ImportDialog from "../../data/ImportDialog";
import { useEditor } from "../../state/editor";
import { useSession } from "../../state/session";
import { forgetLastNote } from "../../shell/lastNote";
import { Row, rowButtonClass, RowDialog } from "./Row";

/** Taking one's notes out: rarely used, so it lives here and not in the menus. */
export function ExportRow() {
  const [exporting, setExporting] = useState(false);
  return (
    <Row
      icon={Archive}
      title="Export my vaults"
      status="A ZIP with a folder for each vault, its Markdown notes, PDFs and images; each folder opens in Obsidian as a vault (no history, trash or checkpoints)."
      action={
        <button type="button" onClick={() => setExporting(true)} className={rowButtonClass}>
          Export my vaults…
        </button>
      }
    >
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
    </Row>
  );
}

export function ImportRow() {
  const [importing, setImporting] = useState(false);
  return (
    <Row
      icon={ArchiveRestore}
      title="Import vaults"
      status="A ZIP such as the export: each folder becomes a vault, or merges into the vault of that name."
      action={
        <button type="button" onClick={() => setImporting(true)} className={rowButtonClass}>
          Import vaults…
        </button>
      }
    >
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </Row>
  );
}

/** The primary admin can't: the server always needs one, and nobody else can be made it. */
export function DeleteAccountRow() {
  const me = useSession((s) => s.user);
  const [asking, setAsking] = useState(false);
  if (!me) return null;
  const primary = me.role === "primary_admin";
  return (
    <Row
      icon={UserX}
      title="Delete account"
      danger
      status={
        primary
          ? "As the primary admin you can't delete your account: the server always needs one."
          : "Every vault goes for good, with its notes, their history, the trash and the checkpoints, and your API keys and sessions. Nobody can bring it back."
      }
      action={
        <button type="button" disabled={primary} onClick={() => setAsking(true)} className={dangerButtonClass}>
          Delete account…
        </button>
      }
    >
      {asking && <DeleteAccountDialog username={me.username} onClose={() => setAsking(false)} />}
    </Row>
  );
}

/** Needs the password and the username typed out, so neither a stolen session nor a slip deletes the account. */
function DeleteAccountDialog({ username, onClose }: { username: string; onClose(): void }) {
  const id = useId();
  const me = useSession((s) => s.user);
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [typed, setTyped] = useState("");
  const [choice, setChoice] = useState<SharedVaultsChoice>(defaultSharedVaultsChoice);
  const vaults = useVaults();
  // Her own vaults with an active member: the ones the server asks about. A vault shared with nobody isn't one.
  const shared = (vaults.data ?? []).filter((v) => v.owner == null && Number(v.members ?? 0) > 0);
  const remove = useMutation({
    mutationFn: () => call(api.POST("/api/account/delete", { body: { password, confirm: username, ...(shared.length > 0 && { sharedVaults: choice }) } })),
    onSuccess: async () => {
      setPassword("");
      queryClient.clear();
      useEditor.getState().reset();
      await forgetLastNote(me?.id);
      useSession.getState().end("Your account is deleted, with all your vaults and notes.", "wipe");
    },
  });
  const ready = !remove.isPending && !vaults.isPending && password !== "" && repeats(typed, username);

  return (
    <RowDialog title="Delete your account?" alert onSubmit={() => ready && remove.mutate()} onClose={remove.isPending ? undefined : onClose} busy={remove.isPending}>
      <p className="text-text-body">
        Deletes your account for good: every vault with all its notes, their history, the trash and the checkpoints, your API keys and your sessions. Agents
        using your keys stop working at once. Nobody can bring it back, not even an admin.
      </p>
      {shared.length > 0 && (
        <SharedVaultsChoiceField
          legend="Your shared vaults"
          count={shared.length}
          intro={
            <>
              You share {shared.length === 1 ? "this vault" : "these vaults"} with others: <b className="text-text">{shared.map((v) => v.name).join(", ")}</b>.
              What becomes of {shared.length === 1 ? "it" : "them"}?
            </>
          }
          value={choice}
          onChange={setChoice}
        />
      )}
      <PasswordField label="Current password" value={password} onChange={setPassword} autoComplete="current-password" />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-confirm`} className={labelClass}>
          Type <span className="normal-case">{username}</span> to confirm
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
          Cancel
        </button>
        <button type="submit" disabled={!ready} className={`${dangerButtonClass} flex-1`}>
          Delete my account
        </button>
      </div>
    </RowDialog>
  );
}
