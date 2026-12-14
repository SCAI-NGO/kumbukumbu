// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowDown, ArrowUp, Info, TriangleAlert } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import { dangerButtonClass, dangerGhostButtonClass, FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import {
  capabilities,
  ollamaModels,
  priceGroups,
  useAddConnection,
  useChangeConnection,
  useProvidersAdmin,
  useRemoveConnection,
  useRemoveProviderKey,
  useSaveCapability,
  useSaveProviderKey,
  useSaveVoiceSettings,
  voiceRegions,
  type Capability,
  type CapabilitySettings,
  type PriceGroup,
  type ProviderConnection,
  type ProviderRow,
  type ProvidersAdmin,
  type ProviderType,
  type Serves,
  type VoiceSettings,
} from "../../providers/api";
import { Section } from "../settings/Section";
import { useIsAdmin } from "./AdminOnly";

/** Where the README says how to set the sealing key. */
const sealingHelp = "https://github.com/SCAI-NGO/kumbukumbu#external-providers";

/** An address, the same in every language. */
const addressExample = "http://ollama:11434";

const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;
const dialogFrame = "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass = "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";
const keyInputProps = {
  type: "password",
  maxLength: 512,
  autoComplete: "off",
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
} as const;

type Asking =
  | { kind: "add" }
  | { kind: "remove"; connection: ProviderConnection }
  | { kind: "removeKey"; connection: ProviderConnection; cap?: Capability };

/**
 * Admin › External providers (providers admin design §3–§5, §7): the capabilities' settings, the connections with what
 * each does per capability, and the price groups. Without a sealing key only people's own keys are offered (§3); a
 * capability the environment set up shows why instead of its controls (§4).
 */
export default function Providers() {
  const { t } = useTranslation();
  const isAdmin = useIsAdmin() === true;
  const providers = useProvidersAdmin(isAdmin);
  const [asking, setAsking] = useState<Asking | null>(null);
  if (providers.isError) return <FormError>{errorText(providers.error)}</FormError>;
  const view = providers.data;
  if (!view) return null;
  const groups = view.sealing ? view.capabilities.llm?.groups : null;

  return (
    <>
      {view.sealing ? (
        <p className="text-text-body">{t("admin.providers.lead")}</p>
      ) : (
        <Section title={t("admin.providers.noSealingTitle")}>
          <p className="text-text-body">
            <Trans i18nKey="admin.providers.noSealingText" components={{ code: <code className="font-mono text-[0.8125rem]" /> }} />{" "}
            <a href={sealingHelp} target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-[3px]">
              {t("admin.providers.howToSeal")}
            </a>
          </p>
        </Section>
      )}
      {view.keysUnopenable && (
        <p role="note" className="flex gap-2 rounded-[12px] border border-warning/40 bg-warning/10 p-3 text-sm text-text">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 flex-none text-warning" />
          <span>{t("admin.providers.unopenable")}</span>
        </p>
      )}
      <Section title={t("admin.providers.capabilities")}>
        {/* Without a sealing key only the voice settings remain, which own keys go out with too. */}
        {capabilities
          .filter((cap) => view.sealing || isVoice(cap))
          .map((cap) => (
            <CapabilityBlock key={cap} cap={cap} view={view} />
          ))}
      </Section>
      <Section
        title={t("admin.providers.connections")}
        aside={
          <button type="button" onClick={() => setAsking({ kind: "add" })} className={`${secondaryButtonClass} ml-auto`}>
            {t("admin.providers.add")}
          </button>
        }
      >
        {view.connections.map((c, i) => (
          <ConnectionCard
            key={c.id}
            connection={c}
            index={i}
            view={view}
            onRemove={() => setAsking({ kind: "remove", connection: c })}
            onRemoveKey={(cap) => setAsking({ kind: "removeKey", connection: c, cap })}
          />
        ))}
      </Section>
      {groups && <PriceGroups groups={groups} max={view.capabilities.llm.maxGroup} />}
      {asking?.kind === "add" && <AddDialog types={view.types} onClose={() => setAsking(null)} />}
      {asking?.kind === "remove" && <RemoveConnectionDialog connection={asking.connection} onClose={() => setAsking(null)} />}
      {asking?.kind === "removeKey" && <RemoveKeyDialog connection={asking.connection} cap={asking.cap} onClose={() => setAsking(null)} />}
    </>
  );
}

/** Why a capability isn't set up on this page, or null where it is: the environment's lock (§4). */
function useNotHere(view: ProvidersAdmin) {
  const { t } = useTranslation();
  return (cap: Capability) => {
    const by = view.locked[cap];
    return by ? t("admin.providers.locked", { capability: t(`admin.providers.names.${cap}`), by }) : null;
  };
}

const isVoice = (cap: Capability): cap is "read" | "dictate" => cap === "read" || cap === "dictate";

/** The labels of a capability's use and budgets, in its unit (spec §2.1); dictation counts in minutes. Search by meaning's
 * budgets only warn the admin (§6): it is never stopped. */
const unitLabels = {
  embeddings: { used: "admin.providers.poolUsed", person: "admin.providers.personWarn", pool: "admin.providers.poolWarn" },
  llm: { used: "admin.providers.poolUsed", person: "admin.providers.personBudget", pool: "admin.providers.poolBudget" },
  read: { used: "admin.providers.poolUsedCharacters", person: "admin.providers.personBudgetCharacters", pool: "admin.providers.poolBudgetCharacters" },
  dictate: { used: "admin.providers.poolUsedMinutes", person: "admin.providers.personBudgetMinutes", pool: "admin.providers.poolBudgetMinutes" },
} as const;

/** A capability's block (§2.4): the server keys' settings (default connection, for AI actions the highest price group,
 * the two budgets), and for reading aloud and dictation the voice settings, saved on their own and shown without a
 * sealing key too. */
function CapabilityBlock({ cap, view }: { cap: Capability; view: ProvidersAdmin }) {
  const { t } = useTranslation();
  const id = useId();
  const notHere = useNotHere(view)(cap);
  const { voice, ...settings } = view.capabilities[cap];
  // Here, not in the forms: each form is made anew from what the server took, after the save's answer.
  const [savedKeys, setSavedKeys] = useState(false);
  const [savedVoice, setSavedVoice] = useState(false);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-3 border-t border-line pt-3 first:border-t-0 first:pt-0">
      <h3 id={id} className="font-medium text-text">
        {t(`admin.providers.names.${cap}`)}
      </h3>
      {notHere ? (
        <p className="text-[0.875rem] text-text-body">{notHere}</p>
      ) : (
        <>
          {view.sealing && (
            // Anew after a save, from what the server took.
            <ServerKeySettings
              key={JSON.stringify(settings)}
              cap={cap}
              settings={settings}
              view={view}
              titled={isVoice(cap)}
              saved={savedKeys}
              setSaved={setSavedKeys}
            />
          )}
          {isVoice(cap) && voice && <VoiceSettingsForm cap={cap} voice={voice} saved={savedVoice} setSaved={setSavedVoice} />}
        </>
      )}
    </div>
  );
}

const budgetText = (n: number | null) => (n == null ? "" : String(n));
const budgetOf = (text: string) => (text.trim() === "" ? null : Number(text));
const validBudget = (text: string) => text.trim() === "" || (Number.isInteger(Number(text)) && Number(text) >= 0);

/** The settings of the server's keys for a capability, saved together: the server replaces them whole. Budgets in the
 * capability's unit; empty is no limit. Only AI actions have a highest price group. */
function ServerKeySettings({
  cap,
  settings,
  view,
  titled,
  saved,
  setSaved,
}: {
  cap: Capability;
  settings: Omit<CapabilitySettings, "voice">;
  view: ProvidersAdmin;
  titled: boolean;
  saved: boolean;
  setSaved(saved: boolean): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveCapability();
  const labels = unitLabels[cap];
  const serving = view.connections.filter((c) => (c.rows[cap]?.serves ?? "off") !== "off");
  const [defaultConnection, setDefault] = useState(serving.some((c) => c.id === settings.defaultConnection) ? settings.defaultConnection! : "");
  const [maxGroup, setMaxGroup] = useState<PriceGroup | "">(settings.maxGroup ?? "");
  const [person, setPerson] = useState(budgetText(settings.personBudget));
  const [pool, setPool] = useState(budgetText(settings.poolBudget));
  const n = (value: number) => value.toLocaleString(formatLocale());
  const valid = validBudget(person) && validBudget(pool);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate(
      {
        cap,
        body: { defaultConnection: defaultConnection || null, personBudget: budgetOf(person), poolBudget: budgetOf(pool), maxGroup: (cap === "llm" && maxGroup) || null },
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  const field = (suffix: string, label: string, control: ReactNode, error?: string) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-${suffix}`} className={labelClass}>
        {label}
      </label>
      {control}
      {error && (
        <p id={`${id}-${suffix}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
  const budgetInput = (suffix: string, value: string, set: (value: string) => void) => (
    <input
      id={`${id}-${suffix}`}
      type="number"
      min={0}
      step={1}
      inputMode="numeric"
      value={value}
      placeholder={t("admin.providers.noLimit")}
      aria-invalid={!validBudget(value)}
      aria-describedby={validBudget(value) ? undefined : `${id}-${suffix}-error`}
      onChange={(e) => change(set)(e.target.value)}
      className={inputClass}
    />
  );
  const budgetError = (value: string) => (validBudget(value) ? undefined : t("admin.providers.wholeNumber"));
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    setSaved(false);
    set(value);
  };
  const reached = maxGroup && settings.groups ? priceGroups.slice(0, priceGroups.indexOf(maxGroup) + 1).flatMap((g) => settings.groups![g]) : null;

  return (
    <form onSubmit={submit} aria-labelledby={titled ? `${id}-title` : undefined} className="flex flex-col gap-3">
      {titled && (
        <h4 id={`${id}-title`} className={labelClass}>
          {t("admin.providers.serverKeys")}
        </h4>
      )}
      <p className="text-[0.875rem] text-text-body">{t(labels.used, { n: n(Number(settings.poolUsed)) })}</p>
      {cap === "embeddings" && <p className="text-[0.875rem] text-text-body">{t("admin.providers.neverStopped")}</p>}
      {/* What the vaults that never chose run on: a save without a default connection keeps it. */}
      {cap === "embeddings" && settings.legacyDefault && (
        <p className="text-[0.875rem] text-text-body">
          {t("admin.providers.carriedDefault", { type: view.types.find((type) => type.id === settings.legacyDefault)?.name ?? settings.legacyDefault })}
        </p>
      )}
      {field(
        "default",
        t("admin.providers.defaultConnection"),
        <select id={`${id}-default`} value={defaultConnection} onChange={(e) => change(setDefault)(e.target.value)} className={inputClass}>
          <option value="">{t("admin.providers.noDefault")}</option>
          {serving.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>,
      )}
      {cap === "llm" &&
        field(
          "group",
          t("admin.providers.maxGroup"),
          <select id={`${id}-group`} value={maxGroup} onChange={(e) => change(setMaxGroup)(e.target.value as PriceGroup | "")} className={inputClass}>
            <option value="">{t("admin.providers.everyGroup")}</option>
            {priceGroups.map((g) => (
              <option key={g} value={g}>
                {t(`admin.providers.groups.${g}`)}
              </option>
            ))}
          </select>,
        )}
      {reached && <p className="text-[0.875rem] text-muted">{t("admin.providers.includes", { models: reached.join(", ") || "–" })}</p>}
      {field(
        "person",
        t(labels.person),
        budgetInput("person", person, setPerson),
        budgetError(person),
      )}
      {field(
        "pool",
        t(labels.pool),
        budgetInput("pool", pool, setPool),
        budgetError(pool),
      )}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={save.isPending || !valid} className={accentButtonClass}>
          {t("admin.providers.save")}
        </button>
        {saved && <span className="text-sm text-muted">{t("admin.providers.saved")}</span>}
      </div>
    </form>
  );
}

/** The voice settings of reading aloud or dictation (§2.4), which own keys go out with too: the region and zero retention,
 * which the server writes to both, the model, and for reading aloud the default voice. An empty model follows the code's,
 * shown as the placeholder, so an update that moves it moves this server too. Not made anew after a save: the other
 * block's save changes only the shared region and zero retention here, and keeps what is typed in the rest. */
function VoiceSettingsForm({
  cap,
  voice,
  saved,
  setSaved,
}: {
  cap: "read" | "dictate";
  voice: VoiceSettings;
  saved: boolean;
  setSaved(saved: boolean): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveVoiceSettings();
  const [region, setRegion] = useState(voice.region);
  const [zeroRetention, setZeroRetention] = useState(voice.zeroRetention);
  const [model, setModel] = useState(voice.model ?? "");
  // The shared settings follow the server's, saved from either block.
  const shared = `${voice.region} ${voice.zeroRetention}`;
  const [seen, setSeen] = useState(shared);
  if (seen !== shared) {
    setSeen(shared);
    setRegion(voice.region);
    setZeroRetention(voice.zeroRetention);
  }
  const [defaultVoice, setDefaultVoice] = useState(voice.defaultVoice ?? "");
  const change = <T,>(set: (value: T) => void) => (value: T) => {
    setSaved(false);
    set(value);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        cap,
        body: { region, zeroRetention, model: model.trim() || null, defaultVoice: cap === "read" ? defaultVoice.trim() || null : null },
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  const nameInputProps = { maxLength: 64, autoComplete: "off", autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;
  return (
    <form onSubmit={submit} aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h4 id={`${id}-title`} className={labelClass}>
        {t("admin.providers.voiceSettings")}
      </h4>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-region`} className={labelClass}>
          {t("admin.providers.region")}
        </label>
        <select id={`${id}-region`} value={region} onChange={(e) => change(setRegion)(e.target.value)} className={inputClass}>
          {voiceRegions.map((r) => (
            <option key={r} value={r}>
              {t(`voice.settings.regionOptions.${r}`)}
            </option>
          ))}
        </select>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-text">
        <input type="checkbox" checked={zeroRetention} onChange={(e) => change(setZeroRetention)(e.target.checked)} className="size-5 shrink-0 accent-accent" />
        {t("admin.providers.zeroRetention")}
      </label>
      <p className="text-sm text-muted">{t("admin.providers.voiceShared")}</p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-model`} className={labelClass}>
          {t("admin.providers.model")}
        </label>
        <input
          id={`${id}-model`}
          value={model}
          placeholder={voice.defaultModel}
          aria-describedby={`${id}-model-hint`}
          onChange={(e) => change(setModel)(e.target.value)}
          {...nameInputProps}
          className={`${inputClass} font-mono`}
        />
        <p id={`${id}-model-hint`} className="text-sm text-muted">
          {t("admin.providers.modelHint")}
        </p>
      </div>
      {cap === "read" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-voice`} className={labelClass}>
            {t("admin.providers.defaultVoice")}
          </label>
          <input
            id={`${id}-voice`}
            value={defaultVoice}
            onChange={(e) => change(setDefaultVoice)(e.target.value)}
            {...nameInputProps}
            className={`${inputClass} font-mono`}
          />
        </div>
      )}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={save.isPending} className={accentButtonClass}>
          {t("admin.providers.save")}
        </button>
        {saved && <span className="text-sm text-muted">{t("admin.providers.saved")}</span>}
      </div>
    </form>
  );
}

const moveClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-accent";

/** A connection (§2.2, §2.3): its label (renamed in place) and place in the list, which decides between two of a type
 * (§2.5); its key or token; and per capability its type delivers who its server key serves, whether people may bring
 * their own, and a key of the row's own. */
function ConnectionCard({
  connection: c,
  index,
  view,
  onRemove,
  onRemoveKey,
}: {
  connection: ProviderConnection;
  index: number;
  view: ProvidersAdmin;
  onRemove(): void;
  onRemoveKey(cap?: Capability): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangeConnection();
  const [label, setLabel] = useState<string | null>(null);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (label?.trim()) change.mutate({ id: c.id, change: { label: label.trim() } }, { onSuccess: () => setLabel(null) });
  };
  const move = (order: number) => change.mutate({ id: c.id, change: { order } });
  const type = view.types.find((x) => x.id === c.type);
  const endpoint = type?.endpoint === true;
  const caps = capabilities.filter((cap) => c.rows[cap]);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-3 rounded-[12px] border border-line p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <h3 id={id} className="font-medium text-text">
            {c.label}
          </h3>
          <p className="text-[0.875rem] break-words text-text-body">{c.endpoint ? `${type?.name ?? c.type} · ${c.endpoint}` : (type?.name ?? c.type)}</p>
        </div>
        <div className="flex flex-none flex-wrap items-center gap-1">
          <button
            type="button"
            aria-label={t("admin.providers.moveUp", { connection: c.label })}
            title={t("admin.providers.moveUp", { connection: c.label })}
            disabled={index === 0 || change.isPending}
            onClick={() => move(index - 1)}
            className={moveClass}
          >
            <ArrowUp size={18} strokeWidth={1.8} aria-hidden />
          </button>
          <button
            type="button"
            aria-label={t("admin.providers.moveDown", { connection: c.label })}
            title={t("admin.providers.moveDown", { connection: c.label })}
            disabled={index === view.connections.length - 1 || change.isPending}
            onClick={() => move(index + 1)}
            className={moveClass}
          >
            <ArrowDown size={18} strokeWidth={1.8} aria-hidden />
          </button>
          {label === null && (
            <button type="button" onClick={() => setLabel(c.label)} className={secondaryButtonClass}>
              {t("admin.providers.rename")}
            </button>
          )}
          <button type="button" onClick={onRemove} className={dangerGhostButtonClass}>
            {t("admin.providers.removeConnection")}
          </button>
        </div>
      </div>
      {label !== null && (
        <form onSubmit={rename} className="flex flex-wrap items-center gap-2">
          <input
            aria-label={t("admin.providers.labelOf", { connection: c.label })}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            className={`${inputClass} min-w-0 flex-1 basis-48`}
          />
          <button type="submit" disabled={change.isPending || !label.trim()} className={secondaryButtonClass}>
            {t("admin.providers.save")}
          </button>
          <button type="button" onClick={() => setLabel(null)} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
        </form>
      )}
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      {view.sealing && (
        <KeyField
          connection={c}
          last4={c.keyLast4}
          unopenable={c.keyUnopenable}
          label={endpoint ? t("admin.providers.tokenOf", { connection: c.label }) : t("admin.providers.keyOf", { connection: c.label })}
          ending={endpoint ? "admin.providers.tokenEnding" : "admin.providers.keyEnding"}
          onRemove={() => onRemoveKey()}
        />
      )}
      <ul className="flex flex-col">
        {caps.map((cap) => (
          <CapabilityRow
            key={cap}
            cap={cap}
            row={c.rows[cap]!}
            connection={c}
            view={view}
            endpoint={endpoint}
            ownOffered={type?.ownKeys.includes(cap) === true}
            onRemoveKey={() => onRemoveKey(cap)}
          />
        ))}
      </ul>
    </div>
  );
}

/** A key shown by its last four characters with Remove, or typed and saved (checked with the provider first). */
function KeyField({
  connection,
  cap,
  last4,
  unopenable,
  label,
  ending,
  onRemove,
}: {
  connection: ProviderConnection;
  cap?: Capability;
  last4: string | null;
  unopenable: boolean;
  label: string;
  ending: "admin.providers.keyEnding" | "admin.providers.tokenEnding" | "admin.providers.rowKeyEnding";
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveProviderKey();
  const [key, setKey] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim()) save.mutate({ id: connection.id, cap, key: key.trim() }, { onSuccess: () => setKey("") });
  };
  return (
    <div className="flex flex-col gap-2">
      {last4 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.875rem] text-text">{t(ending, { last4 })}</span>
          {unopenable && <span className="text-[0.875rem] text-danger">{t("admin.providers.unopenableKey")}</span>}
          <button type="button" onClick={onRemove} className={dangerGhostButtonClass}>
            {cap ? t("admin.providers.useConnections") : t("admin.providers.removeKey")}
          </button>
        </div>
      )}
      {(!last4 || unopenable) && (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className={`${labelClass} basis-full`}>
            {label}
          </label>
          <input id={id} value={key} onChange={(e) => setKey(e.target.value)} {...keyInputProps} className={`${inputClass} min-w-0 flex-1 basis-48 font-mono`} />
          <button type="submit" disabled={save.isPending || !key.trim()} className={secondaryButtonClass}>
            {cap ? t("admin.providers.set") : t("admin.providers.saveKey")}
          </button>
        </form>
      )}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </div>
  );
}

const serveChoices: readonly Serves[] = ["off", "all", "pick"];

/** One capability of a connection: who its server key serves (with a sealing key only), people's own keys where its type
 * takes them, a key of the row's own, and an Ollama connection's model for search by meaning. */
function CapabilityRow({
  cap,
  row,
  connection: c,
  view,
  endpoint,
  ownOffered,
  onRemoveKey,
}: {
  cap: Capability;
  row: ProviderRow;
  connection: ProviderConnection;
  view: ProvidersAdmin;
  endpoint: boolean;
  ownOffered: boolean;
  onRemoveKey(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangeConnection();
  // Here, not in the form: it is made anew from what the server took, after the save's answer.
  const [savedOllama, setSavedOllama] = useState(false);
  const notHere = useNotHere(view)(cap);
  const name = t(`admin.providers.names.${cap}`);
  // An endpoint serves by its address; otherwise a key that opens, the row's or the connection's.
  const keyed = endpoint || (!!c.keyLast4 && !c.keyUnopenable) || (!!row.keyLast4 && !row.keyUnopenable);
  const set = (rows: { serves?: Serves; own?: boolean }) => change.mutate({ id: c.id, change: { rows: { [cap]: rows } } });
  return (
    <li className="flex flex-col gap-2 border-t border-line py-3 last:pb-0">
      <p id={`${id}-name`} className="font-medium text-text">
        {name}
      </p>
      {notHere ? (
        <p className="text-[0.875rem] text-text-body">{notHere}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {view.sealing ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-serves`} className={labelClass}>
                {t("admin.providers.serves")}
              </label>
              <select
                id={`${id}-serves`}
                aria-label={t("admin.providers.servesFor", { capability: name })}
                value={row.serves}
                disabled={change.isPending}
                onChange={(e) => set({ serves: e.target.value as Serves })}
                className={inputClass}
              >
                {serveChoices.map((s) => (
                  // Without a key only "off" can be chosen, so a row left serving after its key went can still be switched off.
                  <option key={s} value={s} disabled={!keyed && s !== "off"}>
                    {t(`admin.providers.serve.${s}`)}
                  </option>
                ))}
              </select>
              {!keyed && <p className="text-sm text-muted">{t("admin.providers.needsKey")}</p>}
            </div>
          ) : (
            endpoint && (
              <p className="flex gap-2 text-[0.875rem] text-text-body">
                <Info aria-hidden="true" className="mt-0.5 size-4 flex-none text-muted" />
                {t("admin.providers.waitsForSealing")}
              </p>
            )
          )}
          {endpoint ? (
            <p className="text-[0.875rem] text-muted">{t("admin.providers.notForEndpoint")}</p>
          ) : !ownOffered ? (
            // Own keys for search by meaning are TensorX's alone in this version.
            cap === "embeddings" && <p className="text-[0.875rem] text-muted">{t("admin.providers.ownTensorxOnly")}</p>
          ) : (
            <label className="flex min-h-11 items-center gap-2 text-text">
              <input
                type="checkbox"
                aria-describedby={`${id}-name`}
                checked={row.own}
                disabled={change.isPending}
                onChange={(e) => set({ own: e.target.checked })}
                className="size-5 shrink-0 accent-accent"
              />
              {t("admin.providers.ownAllowed")}
            </label>
          )}
          {view.sealing && !endpoint && (
            <div className="flex flex-col gap-1.5">
              <p className={labelClass}>{t("admin.providers.rowKey")}</p>
              {!row.keyLast4 && <p className="text-[0.875rem] text-text-body">{t("admin.providers.connectionsKey")}</p>}
              <KeyField
                connection={c}
                cap={cap}
                last4={row.keyLast4}
                unopenable={row.keyUnopenable}
                label={t("admin.providers.rowKeyOf", { capability: name, connection: c.label })}
                ending="admin.providers.rowKeyEnding"
                onRemove={onRemoveKey}
              />
            </div>
          )}
          {view.sealing && cap === "embeddings" && c.ollama && (
            // Anew after a save, from what the server took.
            <OllamaSettings key={JSON.stringify(c.ollama)} connection={c} settings={c.ollama} saved={savedOllama} setSaved={setSavedOllama} />
          )}
          {change.isError && <FormError>{errorText(change.error)}</FormError>}
        </div>
      )}
    </li>
  );
}

const validKeepAlive = (text: string) => text.trim() !== "" && Number.isInteger(Number(text)) && Number(text) >= 0 && Number(text) <= 60;

/** An Ollama connection's search by meaning: the Qwen3-Embedding size it embeds with, and how many minutes Ollama keeps
 * the model loaded after use (0: not kept), saved by the connection's change. */
function OllamaSettings({
  connection: c,
  settings,
  saved,
  setSaved,
}: {
  connection: ProviderConnection;
  settings: { model: string; keepAliveMinutes: number };
  saved: boolean;
  setSaved(saved: boolean): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangeConnection();
  const [model, setModel] = useState(settings.model);
  const [keepAlive, setKeepAlive] = useState(String(settings.keepAliveMinutes));
  const valid = validKeepAlive(keepAlive);
  const edit = <T,>(set: (value: T) => void) => (value: T) => {
    setSaved(false);
    set(value);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    change.mutate({ id: c.id, change: { ollamaModel: model, keepAliveMinutes: Number(keepAlive) } }, { onSuccess: () => setSaved(true) });
  };
  return (
    <form onSubmit={submit} aria-label={t("admin.providers.ollamaSettings")} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-model`} className={labelClass}>
          {t("admin.providers.model")}
        </label>
        <select
          id={`${id}-model`}
          value={model}
          aria-describedby={`${id}-model-hint`}
          onChange={(e) => edit(setModel)(e.target.value)}
          className={`${inputClass} font-mono`}
        >
          {ollamaModels.map((m) => (
            <option key={m} value={m}>
              {`qwen3-embedding:${m}`}
            </option>
          ))}
        </select>
        <p id={`${id}-model-hint`} className="text-sm text-muted">
          {t("admin.providers.ollamaModelHint")}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-keep`} className={labelClass}>
          {t("admin.providers.keepAlive")}
        </label>
        <input
          id={`${id}-keep`}
          type="number"
          min={0}
          max={60}
          step={1}
          inputMode="numeric"
          value={keepAlive}
          aria-invalid={!valid}
          aria-describedby={valid ? `${id}-keep-hint` : `${id}-keep-hint ${id}-keep-error`}
          onChange={(e) => edit(setKeepAlive)(e.target.value)}
          className={`${inputClass} w-36`}
        />
        <p id={`${id}-keep-hint`} className="text-sm text-muted">
          {t("admin.providers.keepAliveHint")}
        </p>
        {!valid && (
          <p id={`${id}-keep-error`} role="alert" className="text-sm text-danger">
            {t("admin.providers.keepAliveRange")}
          </p>
        )}
      </div>
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={change.isPending || !valid} className={accentButtonClass}>
          {t("admin.providers.save")}
        </button>
        {saved && <span className="text-sm text-muted">{t("admin.providers.saved")}</span>}
      </div>
    </form>
  );
}

/** The price groups as a reference (§7): which curated models each holds; those above the server keys' reach dimmed. */
function PriceGroups({ groups, max }: { groups: Record<PriceGroup, string[]>; max: PriceGroup | null }) {
  const { t } = useTranslation();
  const reach = max ? priceGroups.indexOf(max) : priceGroups.length - 1;
  return (
    <Section title={t("admin.providers.priceGroups")}>
      <p className="text-text-body">{t("admin.providers.priceGroupsLead")}</p>
      <table className="w-full text-left text-[0.875rem]">
        <thead>
          <tr>
            <th scope="col" className={`${labelClass} pb-1.5 font-normal`}>
              {t("admin.providers.group")}
            </th>
            <th scope="col" className={`${labelClass} pb-1.5 font-normal`}>
              {t("admin.providers.models")}
            </th>
          </tr>
        </thead>
        <tbody>
          {priceGroups.map((g, i) => (
            <tr key={g} className={`border-t border-line ${i > reach ? "opacity-50" : ""}`}>
              <th scope="row" className="py-2 pr-3 align-top font-medium text-text">
                {t(`admin.providers.groups.${g}`)}
              </th>
              <td className="py-2 text-text-body">{groups[g]?.join(", ") || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

/** Add connection (§5): a type, a label, and for an endpoint its address; a key is saved on the connection after. */
function AddDialog({ types, onClose }: { types: ProviderType[]; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const add = useAddConnection();
  const [type, setType] = useState(types[0]);
  const [label, setLabel] = useState(types[0]?.name ?? "");
  const [address, setAddress] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!type || !label.trim() || (type.endpoint && !address.trim())) return;
    add.mutate({ type: type.id, label: label.trim(), ...(type.endpoint ? { endpoint: address.trim() } : {}) }, { onSuccess: onClose });
  };
  return (
    <div className={dialogFrame}>
      <form ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {t("admin.providers.addTitle")}
        </h2>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-type`} className={labelClass}>
            {t("admin.providers.type")}
          </label>
          <select
            id={`${id}-type`}
            value={type?.id}
            onChange={(e) => {
              const next = types.find((x) => x.id === e.target.value)!;
              // The label follows the type until it is written by hand.
              if (label === type?.name) setLabel(next.name);
              setType(next);
            }}
            className={inputClass}
          >
            {types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className={labelClass}>
            {t("admin.providers.label")}
          </label>
          <input id={`${id}-label`} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} className={inputClass} />
        </div>
        {type?.endpoint && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-address`} className={labelClass}>
              {t("admin.providers.address")}
            </label>
            <input
              id={`${id}-address`}
              type="url"
              value={address}
              maxLength={2000}
              placeholder={addressExample}
              onChange={(e) => setAddress(e.target.value)}
              aria-describedby={`${id}-address-hint`}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={`${inputClass} font-mono`}
            />
            <p id={`${id}-address-hint`} className="text-sm text-muted">
              {t("admin.providers.addressHint")}
            </p>
          </div>
        )}
        {add.isError && <FormError>{errorText(add.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={add.isPending || !label.trim() || (type?.endpoint && !address.trim())} className={accentButtonClass}>
            {t("admin.providers.addAction")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Asks before a step that can't be undone, as LlmSection's RemoveDialog. */
function ConfirmDialog({ title, text, action, pending, error, onConfirm, onClose }: { title: string; text: string; action: string; pending: boolean; error: unknown; onConfirm(): void; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  return (
    <div className={dialogFrame}>
      <div ref={dialog} role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} className={dialogClass}>
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {title}
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {text}
        </p>
        {error != null && <FormError>{errorText(error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={pending} onClick={onConfirm} className={dangerButtonClass.replace("min-h-12", "min-h-11")}>
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

function RemoveConnectionDialog({ connection, onClose }: { connection: ProviderConnection; onClose(): void }) {
  const { t } = useTranslation();
  const remove = useRemoveConnection();
  return (
    <ConfirmDialog
      title={t("admin.providers.removeTitle", { connection: connection.label })}
      text={t("admin.providers.removeText")}
      action={t("admin.providers.remove")}
      pending={remove.isPending}
      error={remove.isError ? remove.error : null}
      onConfirm={() => remove.mutate(connection.id, { onSuccess: onClose })}
      onClose={onClose}
    />
  );
}

/** Removes the connection's key, or the row's own, after which the row uses the connection's again. */
function RemoveKeyDialog({ connection, cap, onClose }: { connection: ProviderConnection; cap?: Capability; onClose(): void }) {
  const { t } = useTranslation();
  const remove = useRemoveProviderKey();
  const capability = cap ? t(`admin.providers.names.${cap}`) : "";
  return (
    <ConfirmDialog
      title={cap ? t("admin.providers.removeRowKeyTitle", { capability, connection: connection.label }) : t("admin.providers.removeKeyTitle", { connection: connection.label })}
      text={cap ? t("admin.providers.removeRowKeyText", { capability }) : t("admin.providers.removeKeyText")}
      action={t("admin.providers.remove")}
      pending={remove.isPending}
      error={remove.isError ? remove.error : null}
      onConfirm={() => remove.mutate({ id: connection.id, cap }, { onSuccess: onClose })}
      onClose={onClose}
    />
  );
}
