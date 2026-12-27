// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { isDrive, isNotForAi, ownerLabel, type VaultView } from "../api/notes";
import { FormError, labelClass } from "../components/form";
import { CappedRight, isCapped, MixedWarning, mixedVault, NotForAiWarning } from "./rights";

/** A right on a vault, Read · Write · Maintain (UX package spec §0.10); "none" leaves the vault out. */
export type Right = "none" | "read" | "write" | "maintain";

const rights: readonly Right[] = ["none", "read", "write", "maintain"];

/** The lifetimes the server accepts; 0 stands for "never". */
export const expiries: { days: number; label: "days30" | "days90" | "year" | "never" }[] = [
  { days: 30, label: "days30" },
  { days: 90, label: "days90" },
  { days: 365, label: "year" },
  { days: 0, label: "never" },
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

const columns = "grid grid-cols-[minmax(0,1fr)_repeat(4,3.25rem)] items-center";

/**
 * A right per vault as a matrix (UX package spec §8): a row for each vault, a radio for each of None · Read · Write ·
 * Maintain, Maintain in the warning colour; "none" leaves the vault out. `pinned`, the vault the dialog was opened
 * for, comes first, set apart and marked. Underneath, what Write and Maintain are for, then `children`.
 *
 * A right the vault has is kept as it is until another is chosen, so saving unchanged never lowers it. A vault shared
 * with her names its owner, any level may be chosen for it, and one above her own is shown as what it acts as; one
 * choice that covers a vault others write into and a private one is warned about. May publish is offered beside a right
 * on a vault of her own while the server publishes (never on the vault Skills), and goes with the right when "None" is
 * chosen; without `onPublishChange` (a WebDAV share, which never publishes) it isn't offered at all. For an `agent` (an
 * app or a key, not a WebDAV share), a vault marked Not for AI with a right warns on its row (ADR 0144), and a drive
 * offers Read at most, and says so where its owner hasn't let agents read it yet (ADR 0227).
 */
export function VaultMatrix({
  vaults,
  chosen,
  onChange,
  publish = [],
  onPublishChange,
  pinned,
  agent = true,
  children,
}: {
  vaults: UseQueryResult<VaultView[]>;
  chosen: Record<string, Right>;
  onChange(chosen: Record<string, Right>): void;
  publish?: string[];
  onPublishChange?(publish: string[]): void;
  pinned?: string;
  agent?: boolean;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const session = useQuery({ queryKey: ["session"], queryFn: () => call(api.GET("/api/session")) });
  const publishEnabled = session.data?.publishEnabled === true && onPublishChange !== undefined;
  const mixed = mixedVault(vaults.data, Object.keys(grant(chosen)));
  const list = vaults.data ?? [];
  const ordered = [...list.filter((v) => v.name === pinned), ...list.filter((v) => v.name !== pinned)];
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="flex flex-col gap-1">
      <p id={`${id}-label`} className={labelClass}>
        {t("routes.matrix.vaults")}
      </p>
      {vaults.isPending && <p className="text-muted">{t("routes.matrix.loading")}</p>}
      {vaults.isError && <FormError>{errorText(vaults.error)}</FormError>}
      {vaults.data?.length === 0 && <p className="text-text-body">{t("routes.matrix.none")}</p>}
      {list.length > 0 && (
        <div aria-hidden className={`${columns} px-2 text-center text-[0.75rem] text-muted`}>
          <span />
          {rights.map((right) => (
            <span key={right} className={right === "maintain" ? "text-warning" : undefined}>
              {t(`routes.rights.${right}`)}
            </span>
          ))}
        </div>
      )}
      {ordered.map((vault) => {
        const right = chosen[vault.name] ?? "none";
        const shared = vault.owner != null && t("routes.matrix.sharedBy", { owner: ownerLabel(vault) });
        const isPinned = vault.name === pinned;
        const readOnly = agent && isDrive(vault);
        return (
          <fieldset key={vault.name} className={`flex min-w-0 flex-col gap-1 rounded-[10px] px-2 ${isPinned ? "bg-surface-2 py-1" : ""}`}>
            <legend className="sr-only">
              {vault.name}
              {shared && ` ${shared}`}
              {isPinned && t("routes.matrix.fromMenuSpoken")}
            </legend>
            <div className={columns}>
              <span aria-hidden className="min-w-0 break-words text-text">
                {vault.name}
                {shared && <span className="ml-2 text-sm text-muted">{shared}</span>}
                {isPinned && <span className="ml-2 text-sm text-muted">{t("routes.matrix.fromMenu")}</span>}
              </span>
              {rights.map((r) => readOnly && r !== right && (r === "write" || r === "maintain") ? (
                <span key={r} />
              ) : (
                <label key={r} className="flex min-h-11 cursor-pointer items-center justify-center">
                  <input
                    type="radio"
                    name={`${id}-${vault.name}`}
                    value={r}
                    aria-label={t(`routes.rights.${r}`)}
                    checked={right === r}
                    onChange={() => {
                      onChange({ ...chosen, [vault.name]: r });
                      if (r === "none" && publish.includes(vault.name)) onPublishChange?.(publish.filter((v) => v !== vault.name));
                    }}
                    className={`size-5 ${r === "maintain" ? "accent-warning" : "accent-accent"}`}
                  />
                </label>
              ))}
            </div>
            {publishEnabled && vault.owner == null && vault.kind !== "skills" && right !== "none" && (
              <>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
                  <input
                    type="checkbox"
                    checked={publish.includes(vault.name)}
                    aria-describedby={publish.includes(vault.name) ? `${id}-${vault.name}-publish` : undefined}
                    onChange={(e) => onPublishChange?.(e.target.checked ? [...publish, vault.name] : publish.filter((v) => v !== vault.name))}
                    className="size-5 accent-accent"
                  />
                  {t("routes.matrix.mayPublish")}
                </label>
                {publish.includes(vault.name) && (
                  <p id={`${id}-${vault.name}-publish`} className="text-sm text-muted">
                    {t("routes.matrix.mayPublishHint")}
                  </p>
                )}
              </>
            )}
            {readOnly && right !== "none" && (
              <p className={`text-sm ${vault.agentsRead ? "text-muted" : "text-warning"}`}>
                {vault.agentsRead ? t("routes.matrix.driveOnly") : t("routes.matrix.driveOff", { vault: vault.name })}
              </p>
            )}
            {agent && right !== "none" && isNotForAi(vault) && <NotForAiWarning vaults={[vault.name]} />}
            {right !== "none" && isCapped(right, vault) && (
              <p className="text-sm text-muted">
                <CappedRight right={right} vault={vault} />
              </p>
            )}
          </fieldset>
        );
      })}
      {mixed && <MixedWarning vault={mixed} />}
      <p className="text-sm text-muted">
        {t("routes.matrix.hint")}
        {children && <> {children}</>}
      </p>
    </div>
  );
}

/** How long it lasts; 0 stands for "never". `children` is the hint underneath. */
export function ExpiryPicker({ value, onChange, children }: { value: number; onChange(days: number): void; children?: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className={`${labelClass} mb-1`}>{t("routes.expiry.label")}</legend>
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
            {t(`routes.expiry.${expiry.label}`)}
          </label>
        ))}
      </div>
      {children && <p className="text-sm text-muted">{children}</p>}
    </fieldset>
  );
}

/**
 * The rights a new credential starts with, until the user chooses one herself: Read on the vault Skills for an agent
 * (an app or a key, not a drive), recognised by its `kind`, never by its name, and Write on `pinned`, the vault the
 * dialog was opened for (Read for an agent on a drive), once the list is in and has it. Her first choice takes over from there, whatever the list or
 * the kind does after. Returns the rights and the setter for her own changes.
 */
export function useChosenRights(
  vaults: UseQueryResult<VaultView[]>,
  { agent = true, pinned }: { agent?: boolean; pinned?: string } = {},
): readonly [Record<string, Right>, (next: Record<string, Right>) => void] {
  const [chosen, setChosen] = useState<Record<string, Right> | null>(null);
  const skills = agent ? vaults.data?.find((v) => v.kind === "skills")?.name : undefined;
  const pin = vaults.data?.find((v) => v.name === pinned);
  const preset: Record<string, Right> = { ...(skills ? { [skills]: "read" } : {}), ...(pin ? { [pin.name]: agent && isDrive(pin) ? "read" : "write" } : {}) };
  return [chosen ?? preset, setChosen];
}

