// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { byokProvider, useByok } from "../api/notes";
import { useDialog } from "../hooks/useDialog";
import { FormError, primaryButtonClass, secondaryButtonClass, TextField } from "../components/form";

// Only when chosen: the import and its ZIP reader stay out of the shell's bundle.
const ImportDialog = lazy(() => import("../data/ImportDialog"));

/**
 * Asks for a vault's name and creates it; the server says what a name may be. With her own TensorX key saved, the dialog
 * offers TensorX, ticked, says so in one line and names it in the create; unticked, or before the key's status is known,
 * the vault stays on this server. "Start from the example" adds Campy Data Science instead, through the import of the
 * ZIP the app ships (UX package spec §11.9), its preview first.
 */
export default function NewVaultDialog(props: { onClose(): void; onCreated(name: string): void }) {
  const [example, setExample] = useState(false);
  if (example)
    return (
      <Suspense>
        <ImportDialog example={__EXAMPLE_VAULT__} onClose={props.onClose} />
      </Suspense>
    );
  return <NameDialog {...props} onExample={() => setExample(true)} />;
}

function NameDialog({ onClose, onCreated, onExample }: { onClose(): void; onCreated(name: string): void; onExample(): void }) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const byok = useByok();
  const withKey = byok.data?.offered === true && byok.data.keySaved;
  const [tensorx, setTensorx] = useState(true);
  const create = useMutation({
    // The choice goes with the create: unticked, nothing of the vault is ever embedded with the key.
    mutationFn: () => call(api.POST("/api/vaults", { body: withKey ? { name, provider: tensorx ? byokProvider : "internal" } : { name } })),
    onSuccess: async (vault) => {
      await queryClient.invalidateQueries({ queryKey: ["vaults"] });
      onCreated(vault.name);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate();
  };

  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-vault-title"
        onSubmit={submit}
        className="k-sheet flex w-full max-w-md flex-col gap-4 rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id="new-vault-title" className="text-[1.375rem] font-bold text-text">
          {t("shell.vaultSwitcher.newVault")}
        </h2>
        <TextField label={t("shell.newFolder.name")} value={name} onChange={setName} autoComplete="off" />
        {withKey && (
          <div className="flex min-h-11 items-start gap-3 text-text">
            <input
              id="new-vault-tensorx"
              type="checkbox"
              checked={tensorx}
              onChange={(e) => setTensorx(e.target.checked)}
              aria-describedby="new-vault-tensorx-note"
              className="mt-1 size-4 flex-none accent-accent"
            />
            <span className="flex flex-col gap-0.5">
              <label htmlFor="new-vault-tensorx">{t("shell.newVault.tensorx")}</label>
              <span id="new-vault-tensorx-note" className="text-sm text-muted">
                {t("shell.newVault.tensorxNote")}
              </span>
            </span>
          </div>
        )}
        {create.isError && <FormError>{errorText(create.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={create.isPending || !name.trim()} className={primaryButtonClass}>
            {t("shell.newVault.create")}
          </button>
        </div>
        <button type="button" onClick={onExample} className="min-h-11 self-start text-left text-accent-text underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent">
          {t("shell.newVault.example", { name: "Campy Data Science" })}
        </button>
      </form>
    </div>
  );
}
