// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { byokProvider, useByok, useVaults } from "../api/notes";
import { useDialog } from "../hooks/useDialog";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass, TextField } from "../components/form";
import VaultKindMark from "../vaults/VaultKindMark";
import { useDrivesAllowed } from "../api/drives";
import AddDriveDialog from "../drives/AddDriveDialog";

// Only when chosen: the import and its ZIP reader stay out of the shell's bundle.
const ImportDialog = lazy(() => import("../data/ImportDialog"));

/**
 * Asks for a vault's name and creates it; the server says what a name may be. With her own TensorX key saved, the dialog
 * offers TensorX, ticked, says so in one line and names it in the create; unticked, or before the key's status is known,
 * the vault stays on this server. The kind is a list of choices (mount vaults design §7.1): an empty vault; a Wikipedia
 * vault, only where the admin allows it and while she has none, else "Open your Wikipedia vault"; and, last, Campy Data
 * Science, which adds the example through the import of the ZIP the app ships (UX package spec §11.9), its preview
 * first. Where her admin allows drives, a drive too, which goes on to Add a drive (WebDAV drives design §10). A new
 * Wikipedia vault tells `onCreated` to go on to Add articles.
 */
export type Created = (name: string, then?: { addArticles: true }) => void;

export default function NewVaultDialog(props: { onClose(): void; onCreated: Created }) {
  const [example, setExample] = useState(false);
  const [drive, setDrive] = useState(false);
  if (drive) return <AddDriveDialog onClose={props.onClose} onAdded={(name) => props.onCreated(name)} />;
  if (example)
    return (
      <Suspense>
        <ImportDialog example={__EXAMPLE_VAULT__} onClose={props.onClose} />
      </Suspense>
    );
  return <NameDialog {...props} onExample={() => setExample(true)} onDrive={() => setDrive(true)} />;
}

type Choice = "empty" | "wikipedia" | "open" | "drive" | "example";

function NameDialog({ onClose, onCreated, onExample, onDrive }: { onClose(): void; onCreated: Created; onExample(): void; onDrive(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const [name, setName] = useState("");
  const [choice, setChoice] = useState<Choice>("empty");
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const byok = useByok();
  // Until the server has said, the Wikipedia choice stays out: a refusal after choosing it would be the worse surprise.
  const wikipedia = useQuery({ queryKey: ["wikipedia-account"], queryFn: () => call(api.GET("/api/account/wikipedia")), staleTime: 60_000 });
  const drives = useDrivesAllowed();
  const vaults = useVaults();
  const hers = vaults.data?.find((v) => v.kind === "wikipedia" && v.owner == null);
  const withKey = byok.data?.offered === true && byok.data.keySaved;
  const [tensorx, setTensorx] = useState(true);
  const create = useMutation({
    // The choice goes with the create: unticked, nothing of the vault is ever embedded with the key.
    mutationFn: () =>
      call(api.POST("/api/vaults", { body: choice === "wikipedia" ? { name, kind: "wikipedia" } : withKey ? { name, provider: tensorx ? byokProvider : "internal" } : { name } })),
    onSuccess: async (vault) => {
      await queryClient.invalidateQueries({ queryKey: ["vaults"] });
      if (choice === "wikipedia") onCreated(vault.name, { addArticles: true });
      else onCreated(vault.name);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (choice === "open" && hers) onCreated(hers.name);
    else if (choice === "example") onExample();
    else if (choice === "drive") onDrive();
    else create.mutate();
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
        <fieldset role="radiogroup" className="flex flex-col gap-1">
          <legend className={labelClass}>{t("shell.newVault.choices")}</legend>
          {[
            { value: "empty", label: t("shell.newVault.empty"), note: null, mark: null },
            ...(hers
              ? [{ value: "open", label: t("shell.newVault.openWikipedia"), note: hers.name, mark: "wikipedia" as const }]
              : wikipedia.data?.allowed
                ? [{ value: "wikipedia", label: t("shell.newVault.wikipedia"), note: t("shell.newVault.wikipediaNote"), mark: "wikipedia" as const }]
                : []),
            ...(drives.data ? [{ value: "drive", label: t("shell.newVault.drive"), note: t("shell.newVault.driveNote"), mark: "drive" as const }] : []),
            { value: "example", label: "Campy Data Science", note: null, mark: null },
          ].map((c) => (
            <label key={c.value} className="flex min-h-11 items-start gap-3 text-text">
              <input type="radio" name={`${id}-kind`} value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value as Choice)} className="mt-1 size-4 flex-none accent-accent" />
              <span className="flex flex-col gap-0.5">
                <span className="flex items-center gap-2">
                  {c.label}
                  <VaultKindMark mark={c.mark} />
                </span>
                {c.note && <span className="text-sm text-muted">{c.note}</span>}
              </span>
            </label>
          ))}
        </fieldset>
        {(choice === "empty" || choice === "wikipedia") && <TextField label={t("shell.newFolder.name")} value={name} onChange={setName} autoComplete="off" first />}
        {choice === "empty" && withKey && (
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
          <button type="submit" disabled={create.isPending || ((choice === "empty" || choice === "wikipedia") && !name.trim())} className={primaryButtonClass}>
            {choice === "open" ? t("shell.newVault.openWikipedia") : choice === "drive" ? t("common.continue") : choice === "example" ? t("shell.newVault.example", { name: "Campy Data Science" }) : t("shell.newVault.create")}
          </button>
        </div>
      </form>
    </div>
  );
}
