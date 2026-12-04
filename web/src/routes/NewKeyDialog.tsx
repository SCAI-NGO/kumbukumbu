// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { ownerLabel, useVaults, type VaultView } from "../api/notes";
import type { components } from "../api/schema";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass, TextField } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { FetchSwitch, useCurlEnabled } from "./MayFetch";
import { CappedRight, isCapped, maintainSentence, MixedWarning, mixedVault } from "./rights";

type Created = components["schemas"]["CreatedApiKeyView"];
export type Right = "none" | "read" | "write" | "maintain";

const rights: { value: Right; label: string }[] = [
  { value: "none", label: "None" },
  { value: "read", label: "Read" },
  { value: "write", label: "Read and write" },
  { value: "maintain", label: "Maintain" },
];

/** The lifetimes the server accepts; 0 stands for "never". */
export const expiries: { days: number; label: string }[] = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
  { days: 0, label: "Never" },
];

// A neutral raised state when chosen, never the accent (UX package spec §0.9).
export const segmentClass =
  "flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[8px] px-2 text-center text-sm text-text-body has-checked:bg-raised has-checked:font-medium has-checked:text-text has-focus-visible:outline-2 has-focus-visible:outline-accent";
// Maintain keeps its warning colour when chosen: a ring on the darker ground instead of the accent fill.
export const maintainClass =
  "flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-[8px] px-2 text-center text-sm text-warning has-checked:bg-bg has-checked:font-medium has-checked:inset-ring has-checked:inset-ring-warning has-focus-visible:outline-2 has-focus-visible:outline-accent";

/** The vaults that got a right, as the server takes them. */
export const grant = (chosen: Record<string, Right>) => Object.fromEntries(Object.entries(chosen).filter(([, right]) => right !== "none"));

/** May publish as the server takes it: left out when it names no vault, which the server reads the same. */
export const publishing = (publish: string[]) => (publish.length > 0 ? { publish } : {});

/**
 * A right per vault, as one group of radios for each; "none" leaves the vault out. `children` is the hint underneath.
 * A right the vault has is kept as it is until another is chosen, so saving unchanged never lowers it. A vault shared
 * with her names its owner, any level may be chosen for it, and one above her own is shown as what it acts as; one
 * choice that covers a vault others write into and a private one is warned about. May publish is offered beside a right
 * on a vault of her own while the server publishes (never on the vault Skills), and goes with the right when "None" is chosen; without
 * `onPublishChange` (a WebDAV share, which never publishes) it isn't offered at all.
 */
export function RightsPicker({
  vaults,
  chosen,
  onChange,
  publish = [],
  onPublishChange,
  children,
}: {
  vaults: UseQueryResult<VaultView[]>;
  chosen: Record<string, Right>;
  onChange(chosen: Record<string, Right>): void;
  publish?: string[];
  onPublishChange?(publish: string[]): void;
  children?: ReactNode;
}) {
  const id = useId();
  const session = useQuery({ queryKey: ["session"], queryFn: () => call(api.GET("/api/session")) });
  const publishEnabled = session.data?.publishEnabled === true && onPublishChange !== undefined;
  const mixed = mixedVault(vaults.data, Object.keys(grant(chosen)));
  return (
    <div className="flex flex-col gap-3">
      <p className={labelClass}>Vaults</p>
      {vaults.isPending && <p className="text-muted">Loading your vaults…</p>}
      {vaults.isError && <FormError>{errorText(vaults.error)}</FormError>}
      {vaults.data?.length === 0 && <p className="text-text-body">You have no vault yet. Make one first.</p>}
      {vaults.data?.map((vault) => (
        <fieldset key={vault.name} className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-text">
            {vault.name}
            {vault.owner != null && <span className="ml-2 text-sm text-muted">shared by {ownerLabel(vault)}</span>}
          </legend>
          <div className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
            {rights.map((right) => (
              <label key={right.value} className={right.value === "maintain" ? maintainClass : segmentClass}>
                <input
                  type="radio"
                  name={`${id}-${vault.name}`}
                  value={right.value}
                  checked={(chosen[vault.name] ?? "none") === right.value}
                  onChange={() => {
                    onChange({ ...chosen, [vault.name]: right.value });
                    if (right.value === "none" && publish.includes(vault.name)) onPublishChange?.(publish.filter((v) => v !== vault.name));
                  }}
                  className="sr-only"
                />
                {right.label}
              </label>
            ))}
          </div>
          {chosen[vault.name] === "maintain" && <p className="text-sm text-warning">{maintainSentence}</p>}
          {publishEnabled && vault.owner == null && vault.kind !== "skills" && (chosen[vault.name] ?? "none") !== "none" && (
            <>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
                <input
                  type="checkbox"
                  checked={publish.includes(vault.name)}
                  aria-describedby={publish.includes(vault.name) ? `${id}-${vault.name}-publish` : undefined}
                  onChange={(e) => onPublishChange?.(e.target.checked ? [...publish, vault.name] : publish.filter((v) => v !== vault.name))}
                  className="size-5 accent-accent"
                />
                May publish
              </label>
              {publish.includes(vault.name) && <p id={`${id}-${vault.name}-publish`} className="text-sm text-muted">Can publish this vault's notes behind a secret link, update and withdraw them.</p>}
            </>
          )}
          {chosen[vault.name] && isCapped(chosen[vault.name], vault) && (
            <p className="text-sm text-muted">
              <CappedRight right={chosen[vault.name]} vault={vault} />
            </p>
          )}
        </fieldset>
      ))}
      {mixed && <MixedWarning vault={mixed} />}
      {children && <p className="text-sm text-muted">{children}</p>}
    </div>
  );
}

/** How long it lasts; 0 stands for "never". `children` is the hint underneath. */
export function ExpiryPicker({ value, onChange, children }: { value: number; onChange(days: number): void; children?: ReactNode }) {
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className={`${labelClass} mb-1`}>Expires after</legend>
      <div className="flex rounded-[10px] border border-line bg-surface-2 p-0.5">
        {expiries.map((expiry) => (
          <label key={expiry.days} className={segmentClass}>
            <input
              type="radio"
              name={`${id}-expiry`}
              value={expiry.days}
              checked={value === expiry.days}
              onChange={() => onChange(expiry.days)}
              className="sr-only"
            />
            {expiry.label}
          </label>
        ))}
      </div>
      {children && <p className="text-sm text-muted">{children}</p>}
    </fieldset>
  );
}

/**
 * A new key or connection starts with Read on the vault Skills, recognised by its `kind`, never by its name. Once the
 * list is in and as long as the user hasn't touched a right; she may lower it to None or raise it. Returns the state
 * and the setter for her own changes.
 */
export function useChosenRights(vaults: UseQueryResult<VaultView[]>): readonly [Record<string, Right>, (next: Record<string, Right>) => void] {
  const [chosen, setChosen] = useState<Record<string, Right>>({});
  const touched = useRef(false);
  const list = vaults.data;
  useEffect(() => {
    if (touched.current || !list) return;
    const skills = list.find((v) => v.kind === "skills");
    if (skills) setChosen({ [skills.name]: "read" });
  }, [list]);
  return [
    chosen,
    (next: Record<string, Right>) => {
      touched.current = true;
      setChosen(next);
    },
  ];
}

/** Asks for a key's name and its right per vault; the server says what a name may be. */
export default function NewKeyDialog({ onClose, onCreated }: { onClose(): void; onCreated(created: Created): void }) {
  const id = useId();
  const queryClient = useQueryClient();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const vaults = useVaults();
  const [name, setName] = useState("");
  const [chosen, setChosen] = useChosenRights(vaults);
  const [publish, setPublish] = useState<string[]>([]);
  // A key that expires by itself is the safer default: a forgotten one stops working on its own.
  const [expiresInDays, setExpiresInDays] = useState(90);
  // Off by default (named sources and curl design §3.4); offered only where the server fetches.
  const curl = useCurlEnabled();
  const [mayFetch, setMayFetch] = useState(false);

  const granted = grant(chosen);
  const ready = name.trim() !== "" && Object.keys(granted).length > 0;

  const create = useMutation({
    mutationFn: () => call(api.POST("/api/keys", {
          body: { name, vaults: granted, ...publishing(publish), ...(expiresInDays ? { expiresInDays } : {}), ...(curl && mayFetch ? { mayFetch: true } : {}) },
        })),
    // The result carries the key: it goes to the reveal's state, not the client-wide mutation cache.
    gcTime: 0,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ["keys"] });
      onCreated(created);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) create.mutate();
  };

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        className="k-sheet flex max-h-dvh w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[22px] font-bold text-text">
          New API key
        </h2>
        <TextField label="Name" value={name} onChange={setName} autoComplete="off" />

        <RightsPicker vaults={vaults} chosen={chosen} onChange={setChosen} publish={publish} onPublishChange={setPublish}>
          A key needs a name and at least one vault it may read. Read and write is enough for most agents; choose Maintain only for one you
          trust with the vault's structure.
        </RightsPicker>

        <ExpiryPicker value={expiresInDays} onChange={setExpiresInDays}>
          From then on the key opens nothing, as if revoked; make a new one for the agent.
        </ExpiryPicker>

        {curl && <FetchSwitch checked={mayFetch} onChange={setMayFetch} />}

        {create.isError && <FormError>{errorText(create.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            Cancel
          </button>
          <button type="submit" disabled={create.isPending || !ready} className={primaryButtonClass}>
            Create key
          </button>
        </div>
      </form>
    </div>
  );
}
