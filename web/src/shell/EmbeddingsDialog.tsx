// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { byokProvider, isNotForAi, levelOf, useEmbeddingProviders, type EmbeddingProvider, type VaultView } from "../api/notes";
import { FormError, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale, i18n } from "../i18n/i18n";

/** A text from the server or the admin as a sentence: one full stop at the end, whether it brought one or not. */
const sentence = (text: string) => text.replace(/[.\s]+$/, "") + ".";

/**
 * Whether she may choose a vault's model here: her own vault with search by meaning, where the admin set up an external
 * provider (otherwise there is nothing to choose). The vault's ⋯ menu, its page's Search tab and External's list ask this.
 */
export const canChangeModel = (vault: VaultView, providers: EmbeddingProvider[] | undefined) =>
  levelOf(vault) === "owner" && !!vault.embeddings && !!providers?.some((p) => p.external);

/** A vault's model in a word: "Built-in", "TensorX" for her own key, else the provider's label. */
export const modelLabel = (provider: string, providers: EmbeddingProvider[] | undefined) =>
  provider === byokProvider ? "TensorX" : provider === "internal" ? i18n.t("shell.embeddings.builtIn") : (providers?.find((p) => p.name === provider)?.label ?? provider);

/** The dialog for one of her vaults, from wherever its model is changed: its providers and members looked up here. */
export function VaultModelDialog({ vault, onClose }: { vault: VaultView; onClose(): void }) {
  const providers = useEmbeddingProviders();
  if (!vault.embeddings || !providers.data) return null;
  return <EmbeddingsDialog vault={vault.name} current={vault.embeddings} providers={providers.data} members={Number(vault.members ?? 0)} notForAi={isNotForAi(vault)} onClose={onClose} />;
}

/**
 * Where a vault's search by meaning runs: on this server, or at one of the external providers the admin set up. Before
 * an external one is chosen, the dialog says in plain words what that sends, to whom, and that their promise is theirs.
 * A shared vault's members wrote notes in it too, which go along, either way (collab concept §8): the owner is told
 * how many share it, and that they will be told. A vault marked Not for AI may still go to one, with a warning sign on
 * each external provider and a sentence once one is chosen (ADR 0144): the mark is advice, not a lock.
 */
export default function EmbeddingsDialog({
  vault,
  current,
  providers,
  members = 0,
  notForAi = false,
  onClose,
}: {
  vault: string;
  current: string;
  providers: EmbeddingProvider[];
  members?: number;
  notForAi?: boolean;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState(current);
  const picked = providers.find((p) => p.name === chosen);
  const before = providers.find((p) => p.name === current);
  const sharedWith = members > 0 && t("shell.embeddings.sharedWith", { vault, count: members, n: members.toLocaleString(formatLocale()) });
  const save = useMutation({
    mutationFn: () => call(api.PUT("/api/vaults/{vault}/embeddings", { params: { path: { vault } }, body: { provider: chosen } })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["vaults"] });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (chosen !== current) save.mutate();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-4 overflow-y-auto rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <div>
          <h2 id={`${id}-title`} className="text-[1.375rem] font-bold break-words text-text">
            {t("shell.embeddings.title", { vault })}
          </h2>
          <p className="mt-1 text-text-body">
            {t("shell.embeddings.lead")}
          </p>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t("shell.embeddings.where")}</legend>
          {providers.map((p) => (
            <label
              key={p.name}
              className={`flex min-h-11 items-start gap-3 rounded-[12px] border p-3 ${p.needsKey ? "cursor-not-allowed opacity-70" : "cursor-pointer"} ${p.name === chosen ? "border-accent bg-accent/10" : "border-line bg-surface-2"}`}
            >
              <input
                type="radio"
                name={`${id}-provider`}
                value={p.name}
                checked={p.name === chosen}
                // Her own key's provider, before she saved one: the server would refuse it.
                disabled={p.needsKey}
                onChange={() => setChosen(p.name)}
                className="mt-1 size-4 flex-none accent-accent"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-text">
                  {p.label}
                  {notForAi && p.external && <NotForAiSign vault={vault} provider={p.label} />}
                  {(p.name === current || p.default) && (
                    <span className="text-muted">{` (${[p.name === current && t("shell.embeddings.now"), p.default && t("shell.embeddings.default")].filter(Boolean).join(", ")})`}</span>
                  )}
                </span>
                <span className="text-sm text-muted">{p.external ? p.description || t("shell.embeddings.external") : t("shell.embeddings.internal")}</span>
                {p.needsKey && p.reason && <span className="text-sm text-muted">{sentence(p.reason.charAt(0).toUpperCase() + p.reason.slice(1))}</span>}
                {!p.needsKey && !p.available && p.reason && <span className="text-sm text-muted">{t("shell.embeddings.unavailable", { reason: sentence(p.reason) })}</span>}
              </span>
            </label>
          ))}
        </fieldset>

        {picked?.external && chosen !== current && (
          <div id={`${id}-warning`} role="note" className="flex flex-col gap-2 rounded-[12px] border border-line bg-surface-2 p-3 text-text-body">
            <p>
              <Trans i18nKey="shell.embeddings.sends" values={{ vault, provider: picked.label }} components={{ strong: <strong className="text-text" /> }} />
            </p>
            {notForAi && <p className="text-warning">{t("shell.embeddings.notForAi", { vault, provider: picked.label })}</p>}
            <p>
              <Trans i18nKey="shell.embeddings.searches" values={{ vault }} components={{ strong: <strong className="text-text" /> }} />
            </p>
            <p>
              {t(picked.encrypted ? "shell.embeddings.encrypted" : "shell.embeddings.unencrypted", { provider: picked.label })}
            </p>
            {sharedWith && (
              <p>
                {sharedWith} {t("shell.embeddings.membersGo", { provider: picked.label })}
              </p>
            )}
            {picked.description && <p>{t("shell.embeddings.promises", { provider: picked.label, promise: sentence(picked.description) })}</p>}
            <p>
              {t("shell.embeddings.theirPromise", { vault })}
            </p>
          </div>
        )}
        {!picked?.external && chosen !== current && before?.external && (
          <p id={`${id}-warning`} role="note" className="rounded-[12px] border border-line bg-surface-2 p-3 text-text-body">
            {t("shell.embeddings.back", { provider: before.label })}
            {sharedWith && ` ${sharedWith} ${t("shell.embeddings.membersBack")}`}
          </p>
        )}

        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={save.isPending || chosen === current}
            aria-describedby={chosen !== current && (picked?.external || before?.external) ? `${id}-warning` : undefined}
            className={primaryButtonClass}
          >
            {picked?.external && chosen !== current ? t("shell.embeddings.sendTo", { provider: picked.label }) : t("shell.embeddings.useServer")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** The sign beside an external provider for a vault marked Not for AI, its sentence on hover (ADR 0144). */
export function NotForAiSign({ vault, provider }: { vault: string; provider: string }) {
  const { t } = useTranslation();
  const text = t("shell.embeddings.notForAi", { vault, provider });
  return (
    <span role="img" aria-label={text} title={text} className="ml-1.5 inline-flex align-middle text-warning">
      <TriangleAlert size={14} aria-hidden />
    </span>
  );
}
