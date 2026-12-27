// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Info, KeyRound, Library } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../../api/client";
import { errorText } from "../../api/error-text";
import { byokProvider, useByok, useEmbeddingProviders, useVaults } from "../../api/notes";
import { dangerButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import ListView from "../../components/list/ListView";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { canChangeModel, modelLabel, VaultModelDialog } from "../../shell/EmbeddingsDialog";
import { Section } from "./Section";

const when = (iso: string) => new Date(iso).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" });

/** The page's primary action at its own width (spec §10.3), not the forms' full-width button. */
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;
/** A red ghost: outlined in the danger colour, for a step that a dialog still asks about. */
const dangerGhostClass =
  "min-h-11 flex-none rounded-[10px] border border-danger px-4 font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";
const dialogFrame = "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass = "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";

/**
 * External › Semantic search (UX package spec §11.8, BYOK spec): her own TensorX key, shown only where the server offers
 * it, as a row whose actions open dialogs; then which model each of her vaults uses, each changed in place with the
 * vault's own "Semantic search" dialog (found in 0.9.0-pre.1: she looked for it here). After the first save the
 * app asks once which of her vaults go along, all ticked, and moves none silently, because from then on their text
 * leaves the server. Where the admin's page sets semantic search up (providers admin design §8), it first names the
 * server's connections that embed her vaults and the tokens they spent this month, never a budget; a saved key keeps
 * Remove where it is no longer offered, as she can always take her own key back.
 */
export default function ByokSection() {
  const { t } = useTranslation();
  const id = useId();
  const byok = useByok();
  const vaults = useVaults();
  const providers = useEmbeddingProviders();
  const [asking, setAsking] = useState<"key" | "remove" | null>(null);
  const [offer, setOffer] = useState<string[] | null>(null);
  // The vault whose model is being changed.
  const [changing, setChanging] = useState<string | null>(null);

  const view = byok.data;
  const page = view?.page ?? null;
  const server = page?.server ?? [];
  // Her key's row: where it is offered, or while one is saved, so that it can still be removed.
  const keyed = !!view && (view.offered || (page !== null && view.keySaved));
  if (!view || (!keyed && server.length === 0)) return null;
  const own = (vaults.data ?? []).filter((v) => v.level === "owner" && !v.pending);

  const saved = (first: boolean) => {
    const movable = own.filter((v) => !v.discreet && v.embeddings !== byokProvider).map((v) => v.name);
    if (first && movable.length > 0) setOffer(movable);
  };
  // Without a key, and with every vault on the built-in model, the list would say "Built-in" four times over (§0.13).
  // With the server's connections there is a choice to make, so the list shows from the start.
  const listed = view.keySaved || own.some((v) => v.embeddings === byokProvider) || server.length > 0;
  const changed = own.find((v) => v.name === changing);

  return (
    <Section title={t("settings.byok.title")}>
      {server.length > 0 && (
        <p className="text-text-body">{t("settings.byok.server", { labels: server.join(", "), used: (page?.used ?? 0).toLocaleString(formatLocale()) })}</p>
      )}
      {/* Both speak of her own key: without its row they would offer what she can't add. */}
      {keyed && <p className="text-text-body">{t("settings.byok.intro")}</p>}
      {keyed && (
        <p role="note" className="flex gap-2 rounded-[12px] border border-flag-blue/40 bg-flag-blue/10 p-3 text-sm text-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-flag-blue" />
          {t("settings.byok.note")}
        </p>
      )}
      {keyed && (
        <div role="group" aria-labelledby={`${id}-key`} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line p-4">
          <KeyRound aria-hidden="true" className="size-5 flex-none text-muted" />
          <div className="min-w-0 flex-1 basis-48">
            <h3 id={`${id}-key`} className="font-medium text-text">
              {t("settings.byok.key")}
            </h3>
            <p className="text-[0.875rem] text-text-body">{view.keySaved ? t("settings.byok.saved", { last4: view.last4 ?? "" }) : t("settings.byok.notSaved")}</p>
            {view.keySaved && view.refusedAt && (
              <p className="text-[0.875rem] text-warning">{t("settings.byok.refused", { when: when(view.refusedAt) })}</p>
            )}
          </div>
          {view.keySaved ? (
            <div className="flex flex-wrap gap-2">
              {view.offered && (
                <button type="button" onClick={() => setAsking("key")} className={secondaryButtonClass}>
                  {t("settings.byok.replace")}
                </button>
              )}
              <button type="button" onClick={() => setAsking("remove")} className={dangerGhostClass}>
                {t("settings.byok.remove")}
              </button>
            </div>
          ) : (
            <button type="button" onClick={() => setAsking("key")} className={accentButtonClass}>
              {t("settings.byok.add")}
            </button>
          )}
        </div>
      )}
      {listed && (
        <ListView
          title={t("settings.byok.listTitle")}
          things={t("settings.byok.things")}
          empty={t("settings.byok.empty")}
          items={own.map(
            (v): DataItem => ({
              id: v.name,
              icon: Library,
              title: v.name,
              status: { label: modelLabel(v.embeddings ?? "internal", providers.data), tone: "neutral" },
              ...(canChangeModel(v, providers.data) ? { primaryAction: { label: t("settings.byok.change"), onSelect: () => setChanging(v.name) } } : {}),
            }),
          )}
        />
      )}
      {asking === "key" && (
        <KeyDialog
          replacing={view.keySaved}
          onSaved={(first) => {
            setAsking(null);
            saved(first);
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {asking === "remove" && <RemoveDialog onClose={() => setAsking(null)} />}
      {changed && <VaultModelDialog vault={changed} onClose={() => setChanging(null)} />}
      {offer && <MoveDialog vaults={offer} onClose={() => setOffer(null)} />}
    </Section>
  );
}

/** The key, typed once: checked with TensorX on saving, then kept encrypted and never shown again. */
function KeyDialog({ replacing, onSaved, onClose }: { replacing: boolean; onSaved(first: boolean): void; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  // As it was when the dialog opened: saving changes `replacing` before the dialog closes.
  const [first] = useState(!replacing);
  const dialog = useDialog<HTMLFormElement>(onClose);
  const queryClient = useQueryClient();
  const [key, setKey] = useState("");
  const save = useMutation({
    mutationFn: () => call(api.PUT("/api/account/embeddings-key", { body: { key: key.trim() } })),
    onSuccess: async (view) => {
      queryClient.setQueryData(["byok"], view);
      await queryClient.invalidateQueries({ queryKey: ["embeddings"] });
      onSaved(first);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim()) save.mutate();
  };
  const title = first ? t("settings.byok.addTitle") : t("settings.byok.replaceTitle");

  return (
    <div className={dialogFrame}>
      <form ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {title}
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-key`} className={labelClass}>
            {t("settings.byok.key")}
          </label>
          <input
            id={`${id}-key`}
            type="password"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            className={`${inputClass} font-mono`}
          />
          <p id={`${id}-hint`} className="text-sm text-muted">
            {t("settings.byok.keyHint")}
          </p>
          <p className="text-sm text-text-body">{t("outside.ownKey.search", { provider: "TensorX" })}</p>
        </div>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={save.isPending || !key.trim()} className={accentButtonClass}>
            {t("settings.byok.saveKey")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Removing the key moves its vaults back to the built-in model: said before it happens. */
function RemoveDialog({ onClose }: { onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => call(api.DELETE("/api/account/embeddings-key")),
    onSuccess: async () => {
      await Promise.all(["byok", "embeddings", "vaults"].map((k) => queryClient.invalidateQueries({ queryKey: [k] })));
      onClose();
    },
  });

  return (
    <div className={dialogFrame}>
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("settings.byok.removeTitle")}
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {t("settings.byok.removeText")}
        </p>
        {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className={dangerButtonClass.replace("min-h-12", "min-h-11")}>
            {t("settings.byok.removeKey")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** "Move these N vaults to TensorX too?": each of her own vaults, all ticked; Not now moves none. */
function MoveDialog({ vaults, onClose }: { vaults: string[]; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState(() => new Set(vaults));
  const move = useMutation({
    mutationFn: async () => {
      for (const vault of vaults.filter((v) => chosen.has(v))) {
        await call(api.PUT("/api/vaults/{vault}/embeddings", { params: { path: { vault } }, body: { provider: byokProvider } }));
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["vaults"] }),
    onSuccess: onClose,
  });

  return (
    <div className={dialogFrame}>
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={(e) => {
          e.preventDefault();
          move.mutate();
        }}
        className={dialogClass}
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {t("settings.byok.moveTitle", { count: vaults.length, n: vaults.length.toLocaleString(formatLocale()) })}
        </h2>
        <p className="text-text-body">
          {t("settings.byok.moveText")}
        </p>
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{t("settings.byok.moveLegend")}</legend>
          {vaults.map((vault) => (
            <label key={vault} className="flex min-h-11 items-center gap-3 text-text">
              <input
                type="checkbox"
                name={vault}
                checked={chosen.has(vault)}
                onChange={(e) =>
                  setChosen((before) => {
                    const next = new Set(before);
                    if (e.target.checked) next.add(vault);
                    else next.delete(vault);
                    return next;
                  })
                }
                className="size-4 flex-none accent-accent"
              />
              <span className="min-w-0 break-words">{vault}</span>
            </label>
          ))}
        </fieldset>
        {move.isError && <FormError>{errorText(move.error)}</FormError>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("settings.byok.notNow")}
          </button>
          <button type="submit" disabled={move.isPending || chosen.size === 0} className={`${primaryButtonClass} flex-1`}>
            {t("settings.byok.move")}
          </button>
        </div>
      </form>
    </div>
  );
}
