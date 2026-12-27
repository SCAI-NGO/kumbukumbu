// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowDown, ArrowUp, GripVertical, Info, Plus, Trash2 } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { useAi, useRemoveAiKey, useSaveAiKey, useSaveAiSettings, type AiInfo, type AiUpstream, type GlossaryRow } from "../../ai/api";
import { LevelsSection } from "../../ai/Levels";
import { formatLocale } from "../../i18n/i18n";
import { Section } from "./Section";

/** The page's primary action at its own width, as on Voice. */
const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;
const dangerGhostClass =
  "min-h-11 flex-none rounded-[10px] border border-danger px-4 font-medium text-danger hover:bg-danger/10 focus-visible:outline-2 focus-visible:outline-accent";
const dialogFrame = "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass = "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";
const MAX_TERMS = 300;

/**
 * External › LLM (AI actions spec §9, more AI providers spec §2, §5): the person's connected providers in their order,
 * each switched on or off, by their own key or shared by the server (Add provider, Replace key, Remove); the three levels,
 * each Auto or pinned; and the personal glossary. Above them, what goes to the provider.
 */
export default function LlmSection() {
  const { t } = useTranslation();
  const { data: info } = useAi();
  const [asking, setAsking] = useState<{ kind: "add" } | { kind: "replace" | "remove"; provider: AiUpstream } | null>(null);
  if (!info) return null;
  // A shared upstream without the person's own key may still have one added (§2.4).
  const open = info.upstreams.filter((u) => u.ownKey && !info.connected.some((c) => c.id === u.id && c.last4));

  return (
    <>
      <Section title={t("ai.settings.title")}>
        <p className="text-text-body">{t("ai.settings.intro")}</p>
        <p role="note" className="flex gap-2 rounded-[12px] border border-flag-blue/40 bg-flag-blue/10 p-3 text-sm text-text">
          <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-flag-blue" />
          <span>{t("ai.settings.privacy")}</span>
        </p>
        {info.budget && <ServerBudget info={info} budget={info.budget} />}
        <h3 className="font-medium text-text">{t("ai.settings.providers")}</h3>
        {info.connected.length === 0 ? <p className="text-text-body">{t("ai.settings.noProviders")}</p> : <ProviderList info={info} ask={(kind, provider) => setAsking({ kind, provider })} />}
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
 * What the server's keys provide (providers admin spec §8): which providers, this month's tokens against the person's budget
 * and the everyone-together one, and how far the server's keys reach. Tokens only.
 */
function ServerBudget({ info, budget }: { info: AiInfo; budget: NonNullable<AiInfo["budget"]> }) {
  const { t } = useTranslation();
  const n = (value: number) => value.toLocaleString(formatLocale());
  const figure = (used: number | string, allowed: number | string | null, of: "ai.settings.usedOf" | "ai.settings.poolOf", free: "ai.settings.usedFree" | "ai.settings.poolFree", label: string) => {
    const u = Number(used);
    const a = allowed == null ? null : Number(allowed);
    const percent = a == null ? 0 : a > 0 ? Math.min(100, Math.round((u / a) * 100)) : 100;
    return (
      <div className="flex flex-col gap-1">
        <span className="text-text-body">{a == null ? t(free, { used: n(u) }) : t(of, { used: n(u), allowed: n(a) })}</span>
        {a != null && (
          <span role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 w-full max-w-60 overflow-hidden rounded-full bg-line">
            <span className={`block h-full ${percent > 80 ? "bg-danger" : "bg-accent"}`} style={{ width: `${percent}%` }} />
          </span>
        )}
      </div>
    );
  };
  const names = info.upstreams.filter((u) => u.shared).map((u) => u.name).join(", ");
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-line p-4">
      <p className="font-medium text-text">{t("ai.settings.provided", { names })}</p>
      {figure(budget.used, budget.allowed, "ai.settings.usedOf", "ai.settings.usedFree", t("ai.settings.meterYou"))}
      {figure(budget.poolUsed, budget.poolAllowed, "ai.settings.poolOf", "ai.settings.poolFree", t("ai.settings.meterPool"))}
      {info.maxGroup && <p className="text-sm text-muted">{t("ai.settings.reach", { group: t(`admin.providers.groups.${info.maxGroup}`) })}</p>}
    </div>
  );
}

const moveClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * The connected providers in the person's order (§2.2), which decides who serves a model several offer: dragged by the
 * handle, or moved up and down by the buttons (keyboard, touch); each switched on or off, every change saved at once.
 * A provider the server shares shows without a key of the person's own; a problem listing its models is said on its row.
 */
function ProviderList({ info, ask }: { info: AiInfo; ask(kind: "replace" | "remove", provider: AiUpstream): void }) {
  const { t } = useTranslation();
  const save = useSaveAiSettings();
  const [dragging, setDragging] = useState<string | null>(null);
  const order = info.connected.map(({ id, on }) => ({ id, on }));
  const saveOrder = (next: typeof order) => save.mutate({ upstreams: next });
  const move = (from: number, to: number) => {
    if (from === to || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(to, 0, ...next.splice(from, 1));
    saveOrder(next);
  };

  return (
    <>
      <p className="text-text-body">{t("ai.settings.providersHint")}</p>
      <ol aria-label={t("ai.settings.providers")} className="flex flex-col gap-2">
        {info.connected.map((c, i) => {
          const provider = info.upstreams.find((u) => u.id === c.id) ?? { id: c.id, name: c.id, keyUrl: "", shared: false, ownKey: false };
          return (
            <li
              key={c.id}
              aria-label={provider.name}
              onDragOver={(e) => dragging !== null && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging !== null) move(order.findIndex((o) => o.id === dragging), i);
                setDragging(null);
              }}
              className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[12px] border p-3 ${dragging === c.id ? "border-accent opacity-60" : "border-line"}`}
            >
              <span
                draggable={!save.isPending}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", c.id);
                  setDragging(c.id);
                }}
                onDragEnd={() => setDragging(null)}
                title={t("ai.settings.drag", { provider: provider.name })}
                className="flex size-11 flex-none cursor-grab items-center justify-center text-muted active:cursor-grabbing"
              >
                <GripVertical size={18} strokeWidth={1.8} aria-hidden />
              </span>
              <div className={`min-w-0 flex-1 basis-40 ${c.on ? "" : "opacity-60"}`}>
                <p className="font-medium text-text">{provider.name}</p>
                <p className="text-[0.875rem] text-text-body">{c.last4 ? t("ai.settings.keyEnding", { last4: c.last4 }) : t("ai.settings.shared")}</p>
                {c.problem && <p className="text-[0.875rem] text-danger">{t(`ai.settings.problems.${c.problem}`)}</p>}
              </div>
              <div className="flex flex-none items-center">
                <button type="button" aria-label={t("ai.settings.moveUp", { provider: provider.name })} title={t("ai.settings.moveUp", { provider: provider.name })} disabled={i === 0 || save.isPending} onClick={() => move(i, i - 1)} className={moveClass}>
                  <ArrowUp size={18} strokeWidth={1.8} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={t("ai.settings.moveDown", { provider: provider.name })}
                  title={t("ai.settings.moveDown", { provider: provider.name })}
                  disabled={i === order.length - 1 || save.isPending}
                  onClick={() => move(i, i + 1)}
                  className={moveClass}
                >
                  <ArrowDown size={18} strokeWidth={1.8} aria-hidden />
                </button>
                <label className="flex min-h-11 items-center gap-2 px-2 text-sm text-text">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={t("ai.settings.use", { provider: provider.name })}
                    checked={c.on}
                    disabled={save.isPending}
                    onChange={(e) => saveOrder(order.map((o) => (o.id === c.id ? { ...o, on: e.target.checked } : o)))}
                    className="size-5 shrink-0 accent-accent"
                  />
                </label>
              </div>
              {c.last4 && (
                <div className="flex basis-full flex-wrap gap-2 sm:basis-auto">
                  <button type="button" onClick={() => ask("replace", provider)} className={secondaryButtonClass}>
                    {t("ai.settings.replace")}
                  </button>
                  <button type="button" onClick={() => ask("remove", provider)} className={dangerGhostClass}>
                    {t("ai.settings.remove")}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </>
  );
}

/**
 * Add provider (one to pick where the server offers several), or Replace key: the key typed once, checked with the
 * provider on saving, then shown again by its last four characters only.
 */
function KeyDialog({ providers, replacing = false, onClose }: { providers: AiUpstream[]; replacing?: boolean; onClose(): void }) {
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
          <p className="text-sm text-text-body">{t("outside.ownKey.ai", { provider: chosen.name })}</p>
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

function RemoveDialog({ provider, onClose }: { provider: AiUpstream; onClose(): void }) {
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
          {t(provider.shared ? "ai.settings.removeTextShared" : "ai.settings.removeText", { provider: provider.name })}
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
