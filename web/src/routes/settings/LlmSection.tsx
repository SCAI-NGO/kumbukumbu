// SPDX-License-Identifier: AGPL-3.0-or-later
import { Info, KeyRound, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { levels, useAi, useRemoveAiKey, useSaveAiKey, useSaveAiSettings, type AiInfo, type AiProvider, type GlossaryRow, type Levels } from "../../ai/api";
import { Section } from "./Section";

/** The page's primary action at its own width, as on Voice. */
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;
const dangerGhostClass =
  "min-h-11 flex-none rounded-[10px] border border-danger px-4 font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";
const dialogFrame = "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass = "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";
const MAX_TERMS = 300;

/**
 * External › LLM (AI actions spec §9): the providers with the person's own key (Add provider, Replace key, Remove), the
 * three levels as a model and an effort each, and the personal glossary; above them, what goes to the provider.
 */
export default function LlmSection() {
  const { t } = useTranslation();
  const { data: info } = useAi();
  const [asking, setAsking] = useState<{ kind: "add" } | { kind: "replace" | "remove"; provider: AiProvider } | null>(null);
  if (!info) return null;
  const added = info.providers.filter((p) => info.keys.some((k) => k.provider === p.id));
  const open = info.providers.filter((p) => !added.includes(p));

  return (
    <>
      <Section title={t("ai.settings.title")}>
        <p className="text-text-body">{t("ai.settings.intro")}</p>
        <p role="note" className="flex gap-2 rounded-[12px] border border-flag-blue/40 bg-flag-blue/10 p-3 text-sm text-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-flag-blue" />
          <span>{t("ai.settings.privacy")}</span>
        </p>
        <h3 className="font-medium text-text">{t("ai.settings.providers")}</h3>
        {added.length === 0 && <p className="text-text-body">{t("ai.settings.noProviders")}</p>}
        {added.map((provider) => (
          <div key={provider.id} role="group" aria-label={provider.name} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-line p-4">
            <KeyRound aria-hidden="true" className="size-5 flex-none text-muted" />
            <div className="min-w-0 flex-1 basis-48">
              <p className="font-medium text-text">{provider.name}</p>
              <p className="text-[0.875rem] text-text-body">{t("ai.settings.keyEnding", { last4: info.keys.find((k) => k.provider === provider.id)!.last4 })}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setAsking({ kind: "replace", provider })} className={secondaryButtonClass}>
                {t("ai.settings.replace")}
              </button>
              <button type="button" onClick={() => setAsking({ kind: "remove", provider })} className={dangerGhostClass}>
                {t("ai.settings.remove")}
              </button>
            </div>
          </div>
        ))}
        {open.length > 0 && (
          <button type="button" onClick={() => setAsking({ kind: "add" })} className={`${accentButtonClass} self-start`}>
            {t("ai.settings.add")}
          </button>
        )}
      </Section>
      <LevelsSection info={info} />
      <GlossarySection glossary={info.glossary} />
      {asking?.kind === "add" && <KeyDialog providers={open} onClose={() => setAsking(null)} />}
      {asking?.kind === "replace" && <KeyDialog providers={[asking.provider]} replacing onClose={() => setAsking(null)} />}
      {asking?.kind === "remove" && <RemoveDialog provider={asking.provider} onClose={() => setAsking(null)} />}
    </>
  );
}

/**
 * Add provider (one to pick where the server offers several), or Replace key: the key typed once, checked with the
 * provider on saving, then shown again by its last four characters only.
 */
function KeyDialog({ providers, replacing = false, onClose }: { providers: AiProvider[]; replacing?: boolean; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const save = useSaveAiKey();
  const [chosen, setChosen] = useState(providers[0]);
  const [key, setKey] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim()) save.mutate({ provider: chosen.id, key: key.trim() }, { onSuccess: onClose });
  };
  const host = (() => {
    try {
      return new URL(chosen.keyUrl).host;
    } catch {
      return chosen.keyUrl;
    }
  })();

  return (
    <div className={dialogFrame}>
      <form ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {replacing ? t("ai.settings.replaceTitle", { provider: chosen.name }) : t("ai.settings.addTitle")}
        </h2>
        {!replacing && (
          <fieldset className="flex flex-col gap-1.5">
            <legend className={`${labelClass} mb-1.5`}>{t("ai.settings.provider")}</legend>
            {providers.map((p) => (
              <label key={p.id} className="flex min-h-11 items-center gap-2 text-text">
                <input type="radio" name={`${id}-provider`} checked={p.id === chosen.id} onChange={() => setChosen(p)} className="accent-accent" />
                {p.name}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-key`} className={labelClass}>
            {t("ai.settings.key")}
          </label>
          <input
            id={`${id}-key`}
            type="password"
            value={key}
            maxLength={512}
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
            <Trans
              i18nKey="ai.settings.keyWhere"
              components={{
                link: (
                  <a href={chosen.keyUrl} target="_blank" rel="noopener noreferrer" className="text-accent-text underline underline-offset-2">
                    {host}
                  </a>
                ),
              }}
            />{" "}
            {t("ai.settings.pays")}
          </p>
        </div>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={save.isPending || !key.trim()} className={accentButtonClass}>
            {t("ai.settings.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

function RemoveDialog({ provider, onClose }: { provider: AiProvider; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const remove = useRemoveAiKey();
  return (
    <div className={dialogFrame}>
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("ai.settings.removeTitle", { provider: provider.name })}
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {t("ai.settings.removeText", { provider: provider.name })}
        </p>
        {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(provider.id, { onSuccess: onClose })} className={dangerButtonClass.replace("min-h-12", "min-h-11")}>
            {t("ai.settings.removeKey")}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * The three levels, a model and an effort each: the models of the providers with a key (all of them while there is
 * none), the efforts the model takes. A change is saved at once; Reset goes back to the server's defaults.
 */
export function LevelsSection({ info }: { info: AiInfo }) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveAiSettings();
  const keyed = info.providers.filter((p) => info.keys.some((k) => k.provider === p.id));
  const models = (keyed.length > 0 ? keyed : info.providers).flatMap((p) => p.models);
  const change = (next: Levels) => save.mutate({ levels: next });
  const same = levels.every((l) => info.levels[l].model === info.defaults[l].model && info.levels[l].effort === info.defaults[l].effort);

  return (
    <Section title={t("ai.settings.levels")}>
      <p className="text-text-body">{t("ai.settings.levelsHint")}</p>
      {levels.map((level) => {
        const choice = info.levels[level];
        const model = models.find((m) => m.id === choice.model);
        const name = t(`ai.levels.${level}`);
        return (
          <div key={level} role="group" aria-labelledby={`${id}-${level}`} className="flex flex-wrap items-center gap-3">
            <span id={`${id}-${level}`} className="w-24 flex-none font-medium text-text">
              {name}
            </span>
            <select
              aria-label={t("ai.settings.modelOf", { level: name })}
              value={choice.model}
              onChange={(e) => {
                const next = models.find((m) => m.id === e.target.value)!;
                // An effort the new model doesn't take becomes its middle one.
                const effort = next.efforts.includes(choice.effort) ? choice.effort : next.efforts[Math.floor(next.efforts.length / 2)];
                change({ ...info.levels, [level]: { model: next.id, effort } });
              }}
              className={`${inputClass} w-auto min-w-0 flex-1 basis-48`}
            >
              {!model && <option value={choice.model}>{choice.model}</option>}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              aria-label={t("ai.settings.effortOf", { level: name })}
              value={choice.effort}
              onChange={(e) => change({ ...info.levels, [level]: { ...choice, effort: e.target.value } })}
              className={`${inputClass} w-auto flex-none`}
            >
              {(model?.efforts ?? [choice.effort]).map((effort) => (
                <option key={effort} value={effort}>
                  {["low", "medium", "high"].includes(effort) ? t(`ai.efforts.${effort as "low"}`) : effort}
                </option>
              ))}
            </select>
          </div>
        );
      })}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
      <button type="button" disabled={same || save.isPending} onClick={() => change(info.defaults)} className={`${secondaryButtonClass} self-start`}>
        {t("ai.settings.reset")}
      </button>
    </Section>
  );
}

/** The personal glossary (§5.1), edited in place: a term and what it is a row, saved whole; empty rows are left out. */
function GlossarySection({ glossary }: { glossary: GlossaryRow[] }) {
  const { t } = useTranslation();
  const save = useSaveAiSettings();
  const [rows, setRows] = useState<GlossaryRow[]>(glossary.length > 0 ? glossary : [{ term: "", note: "" }]);
  const [saved, setSaved] = useState(false);
  const set = (i: number, row: GlossaryRow) => {
    setSaved(false);
    setRows(rows.map((r, j) => (j === i ? row : r)));
  };
  const kept = rows.map((r) => ({ term: r.term.trim(), note: r.note.trim() })).filter((r) => r.term);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ glossary: kept }, { onSuccess: () => setSaved(true) });
  };

  return (
    <Section title={t("ai.settings.glossary")} aside={saved && <span className="ml-auto text-sm text-muted">{t("ai.settings.saved")}</span>}>
      <p className="text-text-body">{t("ai.settings.glossaryHint")}</p>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <table className="w-full border-separate border-spacing-y-1.5">
          <thead>
            <tr>
              <th scope="col" className={`${labelClass} text-left font-normal`}>
                {t("ai.settings.term")}
              </th>
              <th scope="col" className={`${labelClass} text-left font-normal`}>
                {t("ai.settings.note")}
              </th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td className="pr-2">
                  <input aria-label={t("ai.settings.term")} value={row.term} maxLength={100} onChange={(e) => set(i, { ...row, term: e.target.value })} className={inputClass} />
                </td>
                <td className="pr-1">
                  <input aria-label={t("ai.settings.note")} value={row.note} maxLength={200} onChange={(e) => set(i, { ...row, note: e.target.value })} className={inputClass} />
                </td>
                <td className="w-11">
                  <button
                    type="button"
                    aria-label={t("ai.settings.removeTerm")}
                    title={t("ai.settings.removeTerm")}
                    onClick={() => {
                      setSaved(false);
                      setRows(rows.filter((_, j) => j !== i));
                    }}
                    className="flex size-11 items-center justify-center rounded-[8px] text-muted hover:text-danger focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <Trash2 size={18} strokeWidth={1.8} aria-hidden />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={rows.length >= MAX_TERMS} onClick={() => setRows([...rows, { term: "", note: "" }])} className={`${secondaryButtonClass} flex items-center gap-1.5`}>
            <Plus size={18} strokeWidth={1.8} aria-hidden />
            {t("ai.settings.addTerm")}
          </button>
          <button type="submit" disabled={save.isPending} className={accentButtonClass}>
            {t("ai.settings.saveGlossary")}
          </button>
        </div>
      </form>
    </Section>
  );
}
