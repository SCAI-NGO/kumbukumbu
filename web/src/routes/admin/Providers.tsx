// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Info,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { TFunction } from "i18next";
import { Trans, useTranslation } from "react-i18next";
import { errorText } from "../../api/error-text";
import {
  dangerButtonClass,
  dangerGhostButtonClass,
  FormError,
  inputClass,
  labelClass,
  primaryButtonClass,
  secondaryButtonClass,
} from "../../components/form";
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
const dialogFrame =
  "fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center";
const dialogClass =
  "flex max-h-full w-full max-w-sm flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5";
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

type Tab = "connections" | "llm" | "embeddings" | "voice";

/** The capabilities each capability tab sets up: reading aloud and dictation share one, as they share their voice settings. */
const tabCapabilities: Record<
  Exclude<Tab, "connections">,
  readonly Capability[]
> = { llm: ["llm"], embeddings: ["embeddings"], voice: ["read", "dictate"] };
const tabIds: readonly Tab[] = ["connections", "llm", "embeddings", "voice"];

/**
 * Admin › External providers (providers admin design §3–§5, §7): a tab for the connections, a compact list whose rows
 * open a dialog each (key, what it serves, people's own keys), and a tab per capability with who serves it and its
 * settings. Without a sealing key only people's own keys are offered (§3); a capability the environment set up shows
 * why instead of its controls (§4).
 */
export default function Providers() {
  const { t } = useTranslation();
  const id = useId();
  const isAdmin = useIsAdmin() === true;
  const providers = useProvidersAdmin(isAdmin);
  const [tab, setTab] = useState<Tab>("connections");
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const refs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  if (providers.isError)
    return <FormError>{errorText(providers.error)}</FormError>;
  const view = providers.data;
  if (!view) return null;
  const opened = view.connections.find((c) => c.id === open);
  const label = (x: Tab) =>
    x === "connections"
      ? t("admin.providers.connections")
      : x === "voice"
        ? t("admin.providers.voice")
        : t(`admin.providers.names.${x}`);
  const onKeyDown = (e: KeyboardEvent) => {
    const at = tabIds.indexOf(tab);
    const to = {
      ArrowLeft: at - 1,
      ArrowRight: at + 1,
      Home: 0,
      End: tabIds.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = tabIds[(to + tabIds.length) % tabIds.length];
    setTab(next);
    refs.current[next]?.focus();
  };

  return (
    <>
      {view.sealing ? (
        <p className="text-text-body">{t("admin.providers.lead")}</p>
      ) : (
        <Section title={t("admin.providers.noSealingTitle")}>
          <p className="text-text-body">
            <Trans
              i18nKey="admin.providers.noSealingText"
              components={{
                code: <code className="font-mono text-[0.8125rem]" />,
              }}
            />{" "}
            <a
              href={sealingHelp}
              target="_blank"
              rel="noreferrer"
              className="text-accent-text underline underline-offset-[3px]"
            >
              {t("admin.providers.howToSeal")}
            </a>
          </p>
        </Section>
      )}
      {view.keysUnopenable && (
        <p
          role="note"
          className="flex gap-2 rounded-[12px] border border-warning/40 bg-warning/10 p-3 text-sm text-text"
        >
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 flex-none text-warning"
          />
          <span>{t("admin.providers.unopenable")}</span>
        </p>
      )}
      {/* Across, as every page's tabs are; wrapping, so four long labels fit a phone. */}
      <div className="flex flex-col gap-4">
        <div
          role="tablist"
          aria-label={t("admin.providers.sections")}
          onKeyDown={onKeyDown}
          className="flex flex-wrap gap-1 rounded-[12px] border border-line p-1"
        >
          {tabIds.map((x) => (
            <button
              key={x}
              ref={(el) => {
                refs.current[x] = el;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${x}`}
              aria-selected={x === tab}
              aria-controls={x === tab ? `${id}-panel` : undefined}
              tabIndex={x === tab ? 0 : -1}
              onClick={() => setTab(x)}
              className={`flex min-h-11 flex-1 items-center justify-center rounded-[10px] px-3 text-center text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:outline-accent ${
                x === tab
                  ? "bg-raised font-medium text-text"
                  : "text-text-body hover:bg-surface-2"
              }`}
            >
              {label(x)}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id={`${id}-panel`}
          aria-labelledby={`${id}-tab-${tab}`}
          className="flex min-w-0 flex-col gap-4"
        >
          {tab === "connections" ? (
            <Section
              title={t("admin.providers.connections")}
              aside={
                <button
                  type="button"
                  onClick={() => setAsking({ kind: "add" })}
                  className={`${secondaryButtonClass} ml-auto`}
                >
                  {t("admin.providers.add")}
                </button>
              }
            >
              <p className="text-[0.875rem] text-text-body">
                {t("admin.providers.listLead")}
              </p>
              <ul className="flex flex-col rounded-[12px] border border-line">
                {view.connections.map((c, i) => (
                  <ConnectionRow
                    key={c.id}
                    connection={c}
                    index={i}
                    view={view}
                    onOpen={() => setOpen(c.id)}
                  />
                ))}
              </ul>
              <Legend sealing={view.sealing} />
            </Section>
          ) : (
            <CapabilityTab
              title={label(tab)}
              caps={tabCapabilities[tab]}
              view={view}
              onOpen={setOpen}
            />
          )}
        </div>
      </div>
      {opened && (
        <ConnectionDialog
          connection={opened}
          index={view.connections.indexOf(opened)}
          view={view}
          onClose={() => setOpen(null)}
          onRemove={() => setAsking({ kind: "remove", connection: opened })}
          onRemoveKey={(cap) =>
            setAsking({ kind: "removeKey", connection: opened, cap })
          }
        />
      )}
      {asking?.kind === "add" && (
        <AddDialog
          types={view.types}
          connections={view.connections}
          onClose={() => setAsking(null)}
          onAdded={setOpen}
        />
      )}
      {asking?.kind === "remove" && (
        <RemoveConnectionDialog
          connection={asking.connection}
          onClose={() => setAsking(null)}
        />
      )}
      {asking?.kind === "removeKey" && (
        <RemoveKeyDialog
          connection={asking.connection}
          cap={asking.cap}
          onClose={() => setAsking(null)}
        />
      )}
    </>
  );
}

/** What a connection does for a capability at a glance: its server key's reach, else people's own keys, else nothing. */
function reachOf(
  c: ProviderConnection,
  cap: Capability,
  view: ProvidersAdmin,
): "all" | "pick" | "own" | null {
  const row = c.rows[cap];
  if (!row || view.locked[cap]) return null;
  if (view.sealing && row.serves !== "off") return row.serves;
  return row.own &&
    view.types.find((x) => x.id === c.type)?.ownKeys.includes(cap)
    ? "own"
    : null;
}

const chipClass = {
  all: "bg-accent text-on-accent",
  pick: "border border-accent text-accent-text",
  own: "border border-dashed border-muted text-muted",
} as const;
const chip =
  "inline-flex min-h-6 items-center rounded-[6px] px-2 text-[0.75rem] font-medium";

function Legend({ sealing }: { sealing: boolean }) {
  const { t } = useTranslation();
  const kinds = sealing
    ? (["all", "pick", "own"] as const)
    : (["own"] as const);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[0.75rem] text-muted">
      {kinds.map((k) => (
        <li key={k} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={`size-2.5 rounded-[3px] ${k === "all" ? "bg-accent" : k === "pick" ? "border border-accent" : "border border-dashed border-muted"}`}
          />
          {t(`admin.providers.legend.${k}`)}
        </li>
      ))}
    </ul>
  );
}

const moveClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-accent";

/** A connection's key as its line shows it: what tells two connections of one type apart. */
function keyOf(c: ProviderConnection, view: ProvidersAdmin, t: TFunction) {
  return view.types.find((x) => x.id === c.type)?.endpoint
    ? { text: t("admin.providers.yourServer"), className: "text-muted" }
    : !view.sealing
      ? null
      : c.keyUnopenable
        ? { text: t("admin.providers.keyBroken"), className: "text-danger" }
        : c.keyLast4
          ? {
              text: t("admin.providers.keyEnding", { last4: c.keyLast4 }),
              className: "text-text-body",
            }
          : { text: t("admin.providers.noKey"), className: "text-warning" };
}

/** A connection's line in the list (§2.2): its label and type, its key, what it serves for whom, and its place in the
 * list, which decides between two that serve the same (§2.5). The line opens the connection's dialog. */
function ConnectionRow({
  connection: c,
  index,
  view,
  onOpen,
}: {
  connection: ProviderConnection;
  index: number;
  view: ProvidersAdmin;
  onOpen(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangeConnection();
  const type = view.types.find((x) => x.id === c.type);
  const move = (order: number) =>
    change.mutate({ id: c.id, change: { order } });
  const key = keyOf(c, view, t);
  const chips = capabilities.flatMap((cap) => {
    const reach = reachOf(c, cap, view);
    return reach
      ? [
          {
            cap,
            reach,
            text: t(`admin.providers.chip.${reach}`, {
              capability: t(`admin.providers.names.${cap}`),
            }),
          },
        ]
      : [];
  });
  return (
    <li className="flex flex-col border-t border-line first:border-t-0">
      <div className="flex items-center gap-1 p-1">
        <button
          type="button"
          onClick={onOpen}
          aria-labelledby={`${id}-label`}
          // Each piece by its own id: read out one after the other, not run together.
          aria-describedby={[
            ...(key ? [`${id}-key`] : []),
            ...(chips.length
              ? chips.map((x) => `${id}-${x.cap}`)
              : [`${id}-none`]),
          ].join(" ")}
          className="flex min-h-12 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[10px] px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <span className="flex min-w-0 flex-[1_1_10rem] flex-col">
            <span id={`${id}-label`} className="font-medium text-text">
              {c.label}
            </span>
            {/* The type only where the label doesn't say it already ("Anthropic" twice said nothing). */}
            {(c.endpoint || c.label !== (type?.name ?? c.type)) && (
              <span className="truncate text-[0.8125rem] text-muted">
                {c.endpoint
                  ? `${type?.name ?? c.type} · ${c.endpoint}`
                  : (type?.name ?? c.type)}
              </span>
            )}
          </span>
          <span className="flex min-w-0 flex-[2_1_16rem] flex-wrap items-center gap-1.5">
            {key && (
              <span
                id={`${id}-key`}
                className={`mr-1 text-[0.8125rem] ${key.className}`}
              >
                {key.text}
              </span>
            )}
            {chips.map((x) => (
              <span
                key={x.cap}
                id={`${id}-${x.cap}`}
                className={`${chip} ${chipClass[x.reach]}`}
              >
                {x.text}
              </span>
            ))}
            {chips.length === 0 && (
              <span id={`${id}-none`} className="text-[0.8125rem] text-muted">
                {t("admin.providers.notInUse")}
              </span>
            )}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-4 flex-none text-muted"
          />
        </button>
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
      </div>
      {change.isError && (
        <div className="px-3 pb-2">
          <FormError>{errorText(change.error)}</FormError>
        </div>
      )}
    </li>
  );
}

/** A capability's tab: the connections that offer it, each opening its dialog, then the capability's settings (§2.4);
 * for AI actions the price groups too (§7). */
function CapabilityTab({
  title,
  caps,
  view,
  onOpen,
}: {
  title: string;
  caps: readonly Capability[];
  view: ProvidersAdmin;
  onOpen(id: string): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const notHere = useNotHere(view);
  const offered = caps.filter((cap) => !notHere(cap));
  const servers = view.connections.flatMap((c) =>
    offered
      .filter((cap) => c.rows[cap])
      .map((cap) => ({
        c,
        cap,
        reach: reachOf(c, cap, view),
        key: keyOf(c, view, t),
      })),
  );
  const groups =
    caps.includes("llm") && view.sealing ? view.capabilities.llm?.groups : null;
  return (
    <Section title={title}>
      {offered.length > 0 && (
        <div
          role="group"
          aria-labelledby={`${id}-served`}
          className="flex flex-col gap-2"
        >
          <h3 id={`${id}-served`} className="font-medium text-text">
            {t("admin.providers.servedBy")}
          </h3>
          {servers.length === 0 ? (
            <p className="text-[0.875rem] text-muted">
              {t("admin.providers.noneOffers")}
            </p>
          ) : (
            <ul className="flex flex-col rounded-[12px] border border-line">
              {servers.map(({ c, cap, reach, key }) => (
                <li
                  key={`${c.id}-${cap}`}
                  className="border-t border-line p-1 first:border-t-0"
                >
                  <button
                    type="button"
                    onClick={() => onOpen(c.id)}
                    className="flex min-h-11 w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] px-2 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="flex min-w-0 flex-[1_1_10rem] flex-col">
                      <span className="font-medium text-text">
                        {caps.length > 1
                          ? `${c.label} · ${t(`admin.providers.names.${cap}`)}`
                          : c.label}
                      </span>
                      {key && (
                        <span className={`text-[0.8125rem] ${key.className}`}>
                          {key.text}
                        </span>
                      )}
                    </span>
                    {reach ? (
                      <span className={`${chip} ${chipClass[reach]}`}>
                        {t(`admin.providers.reach.${reach}`)}
                      </span>
                    ) : (
                      <span className="text-[0.8125rem] text-muted">
                        {t("admin.providers.serve.off")}
                      </span>
                    )}
                    {view.sealing &&
                      view.capabilities[cap].defaultConnection === c.id && (
                        <span className="text-[0.8125rem] text-success">
                          {t("admin.providers.isDefault")}
                        </span>
                      )}
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 flex-none text-muted"
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Without a sealing key only the voice settings remain, which own keys go out with too. */}
      {caps
        .filter((cap) => view.sealing || isVoice(cap))
        .map((cap) => (
          <CapabilityBlock
            key={cap}
            cap={cap}
            view={view}
            titled={caps.length > 1}
          />
        ))}
      {groups && (
        <PriceGroups groups={groups} max={view.capabilities.llm.maxGroup} />
      )}
    </Section>
  );
}

/** Why a capability isn't set up on this page, or null where it is: the environment's lock (§4). */
function useNotHere(view: ProvidersAdmin) {
  const { t } = useTranslation();
  return (cap: Capability) => {
    const by = view.locked[cap];
    return by
      ? t("admin.providers.locked", {
          capability: t(`admin.providers.names.${cap}`),
          by,
        })
      : null;
  };
}

const isVoice = (cap: Capability): cap is "read" | "dictate" =>
  cap === "read" || cap === "dictate";

/** The labels of a capability's use and budgets, in its unit (spec §2.1); dictation counts in minutes. Semantic search's
 * budgets only warn the admin (§6) unless they pause indexing: then they are budgets as AI actions' are. */
const unitLabels = {
  embeddings: {
    used: "admin.providers.poolUsed",
    person: "admin.providers.personWarn",
    pool: "admin.providers.poolWarn",
  },
  llm: {
    used: "admin.providers.poolUsed",
    person: "admin.providers.personBudget",
    pool: "admin.providers.poolBudget",
  },
  read: {
    used: "admin.providers.poolUsedCharacters",
    person: "admin.providers.personBudgetCharacters",
    pool: "admin.providers.poolBudgetCharacters",
  },
  dictate: {
    used: "admin.providers.poolUsedMinutes",
    person: "admin.providers.personBudgetMinutes",
    pool: "admin.providers.poolBudgetMinutes",
  },
} as const;

/** A capability's block (§2.4): the server keys' settings (default connection, for AI actions the highest price group,
 * the two budgets), and for reading aloud and dictation the voice settings, saved on their own and shown without a
 * sealing key too. */
function CapabilityBlock({
  cap,
  view,
  titled,
}: {
  cap: Capability;
  view: ProvidersAdmin;
  titled: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const notHere = useNotHere(view)(cap);
  const { voice, ...settings } = view.capabilities[cap];
  // Here, not in the forms: each form is made anew from what the server took, after the save's answer.
  const [savedKeys, setSavedKeys] = useState(false);
  const [savedVoice, setSavedVoice] = useState(false);
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-3 border-t border-line pt-3 first:border-t-0 first:pt-0"
    >
      <h3 id={id} className={titled ? "font-medium text-text" : "sr-only"}>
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
          {isVoice(cap) && voice && (
            <VoiceSettingsForm
              cap={cap}
              voice={voice}
              saved={savedVoice}
              setSaved={setSavedVoice}
            />
          )}
        </>
      )}
    </div>
  );
}

const budgetText = (n: number | null) => (n == null ? "" : String(n));
const budgetOf = (text: string) => (text.trim() === "" ? null : Number(text));
const validBudget = (text: string) =>
  text.trim() === "" || (Number.isInteger(Number(text)) && Number(text) >= 0);
const validRate = (text: string) => validBudget(text) && budgetOf(text) !== 0;

/** The settings of the server's keys for a capability, saved together: the server replaces them whole. Budgets in the
 * capability's unit; empty is no limit. Only AI actions have a highest price group; only semantic search has a limit per
 * minute, and the choice what happens past a budget. */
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
  const [rate, setRate] = useState(budgetText(settings.tokensPerMinute ?? null));
  const [pause, setPause] = useState(settings.pauseOverBudget ?? false);
  const labels = unitLabels[cap === "embeddings" && pause ? "llm" : cap];
  const serving = view.connections.filter(
    (c) => (c.rows[cap]?.serves ?? "off") !== "off",
  );
  const [defaultConnection, setDefault] = useState(
    serving.some((c) => c.id === settings.defaultConnection)
      ? settings.defaultConnection!
      : "",
  );
  const [maxGroup, setMaxGroup] = useState<PriceGroup | "">(
    settings.maxGroup ?? "",
  );
  const [person, setPerson] = useState(budgetText(settings.personBudget));
  const [pool, setPool] = useState(budgetText(settings.poolBudget));
  const n = (value: number) => value.toLocaleString(formatLocale());
  const valid = validBudget(person) && validBudget(pool) && validRate(rate);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    save.mutate(
      {
        cap,
        body: {
          defaultConnection: defaultConnection || null,
          personBudget: budgetOf(person),
          poolBudget: budgetOf(pool),
          maxGroup: (cap === "llm" && maxGroup) || null,
          ...(cap === "embeddings" && {
            tokensPerMinute: budgetOf(rate),
            pauseOverBudget: pause,
          }),
        },
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  const field = (
    suffix: string,
    label: string,
    control: ReactNode,
    error?: string,
  ) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-${suffix}`} className={labelClass}>
        {label}
      </label>
      {control}
      {error && (
        <p
          id={`${id}-${suffix}-error`}
          role="alert"
          className="text-sm text-danger"
        >
          {error}
        </p>
      )}
    </div>
  );
  const budgetInput = (
    suffix: string,
    value: string,
    set: (value: string) => void,
    ok: (value: string) => boolean = validBudget,
  ) => (
    <input
      id={`${id}-${suffix}`}
      type="number"
      min={ok("0") ? 0 : 1}
      step={1}
      inputMode="numeric"
      value={value}
      placeholder={t("admin.providers.noLimit")}
      aria-invalid={!ok(value)}
      aria-describedby={
        ok(value) ? undefined : `${id}-${suffix}-error`
      }
      onChange={(e) => change(set)(e.target.value)}
      className={inputClass}
    />
  );
  const budgetError = (value: string) =>
    validBudget(value) ? undefined : t("admin.providers.wholeNumber");
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSaved(false);
      set(value);
    };
  const reached =
    maxGroup && settings.groups
      ? priceGroups
          .slice(0, priceGroups.indexOf(maxGroup) + 1)
          .flatMap((g) => settings.groups![g])
      : null;

  return (
    <form
      onSubmit={submit}
      aria-labelledby={titled ? `${id}-title` : undefined}
      className="flex flex-col gap-3"
    >
      {titled && (
        <h4 id={`${id}-title`} className={labelClass}>
          {t("admin.providers.serverKeys")}
        </h4>
      )}
      <p className="text-[0.875rem] text-text-body">
        {t(labels.used, { n: n(Number(settings.poolUsed)) })}
      </p>
      {cap === "embeddings" && (
        <p className="text-[0.875rem] text-text-body">
          {t(
            pause
              ? "admin.providers.pausedAbove"
              : "admin.providers.neverStopped",
          )}
        </p>
      )}
      {/* What the vaults that never chose run on: a save without a default connection keeps it. */}
      {cap === "embeddings" && settings.legacyDefault && (
        <p className="text-[0.875rem] text-text-body">
          {t("admin.providers.carriedDefault", {
            type:
              view.types.find((type) => type.id === settings.legacyDefault)
                ?.name ?? settings.legacyDefault,
          })}
        </p>
      )}
      {field(
        "default",
        t("admin.providers.defaultConnection"),
        <select
          id={`${id}-default`}
          value={defaultConnection}
          onChange={(e) => change(setDefault)(e.target.value)}
          className={inputClass}
        >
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
          <select
            id={`${id}-group`}
            value={maxGroup}
            onChange={(e) =>
              change(setMaxGroup)(e.target.value as PriceGroup | "")
            }
            className={inputClass}
          >
            <option value="">{t("admin.providers.everyGroup")}</option>
            {priceGroups.map((g) => (
              <option key={g} value={g}>
                {t(`admin.providers.groups.${g}`)}
              </option>
            ))}
          </select>,
        )}
      {reached && (
        <p className="text-[0.875rem] text-muted">
          {t("admin.providers.includes", { models: reached.join(", ") || "–" })}
        </p>
      )}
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
      {cap === "embeddings" && (
        <>
          {field(
            "over",
            t("admin.providers.overBudget"),
            <select
              id={`${id}-over`}
              value={pause ? "pause" : "warn"}
              onChange={(e) => change(setPause)(e.target.value === "pause")}
              className={inputClass}
            >
              <option value="warn">{t("admin.providers.warnOnly")}</option>
              <option value="pause">
                {t("admin.providers.pauseIndexing")}
              </option>
            </select>,
          )}
          {field(
            "rate",
            t("admin.providers.perMinute"),
            budgetInput("rate", rate, setRate, validRate),
            validRate(rate)
              ? undefined
              : t("admin.providers.perMinuteRange"),
          )}
        </>
      )}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={save.isPending || !valid}
          className={accentButtonClass}
        >
          {t("admin.providers.save")}
        </button>
        {saved && (
          <span className="text-sm text-muted">
            {t("admin.providers.saved")}
          </span>
        )}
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
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSaved(false);
      set(value);
    };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        cap,
        body: {
          region,
          zeroRetention,
          model: model.trim() || null,
          defaultVoice: cap === "read" ? defaultVoice.trim() || null : null,
        },
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  const nameInputProps = {
    maxLength: 64,
    autoComplete: "off",
    autoCapitalize: "none",
    autoCorrect: "off",
    spellCheck: false,
  } as const;
  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3"
    >
      <h4 id={`${id}-title`} className={labelClass}>
        {t("admin.providers.voiceSettings")}
      </h4>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-region`} className={labelClass}>
          {t("admin.providers.region")}
        </label>
        <select
          id={`${id}-region`}
          value={region}
          onChange={(e) => change(setRegion)(e.target.value)}
          className={inputClass}
        >
          {voiceRegions.map((r) => (
            <option key={r} value={r}>
              {t(`voice.settings.regionOptions.${r}`)}
            </option>
          ))}
        </select>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-text">
        <input
          type="checkbox"
          checked={zeroRetention}
          onChange={(e) => change(setZeroRetention)(e.target.checked)}
          className="size-5 shrink-0 accent-accent"
        />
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
        <button
          type="submit"
          disabled={save.isPending}
          className={accentButtonClass}
        >
          {t("admin.providers.save")}
        </button>
        {saved && (
          <span className="text-sm text-muted">
            {t("admin.providers.saved")}
          </span>
        )}
      </div>
    </form>
  );
}

/** A connection's dialog (§2.2, §2.3): its label (renamed in place), its key or token, and per capability its type
 * delivers who its server key serves and whether people may bring their own; a key of a capability's own, rarely
 * needed, folded away; an Ollama connection's model; removing it. */
function ConnectionDialog({
  connection: c,
  index,
  view,
  onClose,
  onRemove,
  onRemoveKey,
}: {
  connection: ProviderConnection;
  index: number;
  view: ProvidersAdmin;
  onClose(): void;
  onRemove(): void;
  onRemoveKey(cap?: Capability): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const change = useChangeConnection();
  const notHere = useNotHere(view);
  const [label, setLabel] = useState<string | null>(null);
  // Here, not in the form: it is made anew from what the server took, after the save's answer.
  const [savedOllama, setSavedOllama] = useState(false);
  const rename = (e: FormEvent) => {
    e.preventDefault();
    if (label?.trim())
      change.mutate(
        { id: c.id, change: { label: label.trim() } },
        { onSuccess: () => setLabel(null) },
      );
  };
  const type = view.types.find((x) => x.id === c.type);
  const endpoint = type?.endpoint === true;
  const caps = capabilities.filter((cap) => c.rows[cap]);
  const ownRowKeys = caps.some((cap) => c.rows[cap]!.keyLast4);
  const columns = view.sealing
    ? "grid-cols-[minmax(0,1fr)_4.5rem] sm:grid-cols-[minmax(0,1fr)_auto_4.5rem]"
    : "grid-cols-[minmax(0,1fr)_4.5rem]";
  return (
    <div className={dialogFrame}>
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className={dialogClass.replace("max-w-sm", "max-w-2xl")}
      >
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {label === null ? (
              <h2
                id={`${id}-title`}
                className="text-lg font-bold break-words text-text"
              >
                {c.label}
              </h2>
            ) : (
              <form
                onSubmit={rename}
                className="flex flex-wrap items-center gap-2"
              >
                <h2 id={`${id}-title`} className="sr-only">
                  {c.label}
                </h2>
                <input
                  aria-label={t("admin.providers.labelOf", {
                    connection: c.label,
                  })}
                  value={label}
                  maxLength={60}
                  onChange={(e) => setLabel(e.target.value)}
                  data-autofocus
                  className={`${inputClass} min-w-0 flex-1 basis-48`}
                />
                <button
                  type="submit"
                  disabled={change.isPending || !label.trim()}
                  className={secondaryButtonClass}
                >
                  {t("admin.providers.save")}
                </button>
                <button
                  type="button"
                  onClick={() => setLabel(null)}
                  className={secondaryButtonClass}
                >
                  {t("common.cancel")}
                </button>
              </form>
            )}
            <p className="text-[0.875rem] break-words text-muted">
              {t("admin.providers.where", {
                type: c.endpoint
                  ? `${type?.name ?? c.type} · ${c.endpoint}`
                  : (type?.name ?? c.type),
                n: index + 1,
                of: view.connections.length,
              })}
            </p>
          </div>
          <button
            type="button"
            aria-label={t("common.close")}
            onClick={onClose}
            className={moveClass}
          >
            <X size={18} strokeWidth={1.8} aria-hidden />
          </button>
        </div>
        {change.isError && <FormError>{errorText(change.error)}</FormError>}
        {view.sealing && (
          <KeyField
            connection={c}
            last4={c.keyLast4}
            unopenable={c.keyUnopenable}
            label={
              endpoint
                ? t("admin.providers.tokenOf", { connection: c.label })
                : t("admin.providers.keyOf", { connection: c.label })
            }
            ending={
              endpoint
                ? "admin.providers.tokenEnding"
                : "admin.providers.keyEnding"
            }
            onRemove={() => onRemoveKey()}
          />
        )}
        <div
          role="group"
          aria-labelledby={`${id}-does`}
          className="flex flex-col gap-2"
        >
          <h3 id={`${id}-does`} className="font-medium text-text">
            {t("admin.providers.whatItDoes")}
          </h3>
          <div className="flex flex-col rounded-[12px] border border-line">
            <div
              aria-hidden="true"
              className={`hidden ${columns} items-center gap-x-3 px-3 py-2 sm:grid`}
            >
              <span className={labelClass}>
                {t("admin.providers.capability")}
              </span>
              {view.sealing && (
                <span className={labelClass}>
                  {t("admin.providers.serves")}
                </span>
              )}
              <span className={`${labelClass} text-center`}>
                {t("admin.providers.ownKeys")}
              </span>
            </div>
            {caps.map((cap) => (
              <CapabilityLine
                key={cap}
                cap={cap}
                row={c.rows[cap]!}
                connection={c}
                view={view}
                columns={columns}
                notHere={notHere(cap)}
                endpoint={endpoint}
                ownOffered={type?.ownKeys.includes(cap) === true}
              />
            ))}
          </div>
        </div>
        {view.sealing && c.ollama && !notHere("embeddings") && (
          // Anew after a save, from what the server took.
          <OllamaSettings
            key={JSON.stringify(c.ollama)}
            connection={c}
            settings={c.ollama}
            saved={savedOllama}
            setSaved={setSavedOllama}
          />
        )}
        {view.sealing && !endpoint && (
          <details className="group flex flex-col gap-3 border-t border-line pt-3">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
              <ChevronRight
                aria-hidden="true"
                className="size-4 flex-none text-muted transition-transform group-open:rotate-90"
              />
              {ownRowKeys
                ? t("admin.providers.rowKeysInUse")
                : t("admin.providers.rowKeys")}
            </summary>
            <div className="mt-2 flex flex-col gap-4 pl-6">
              <p className="text-[0.875rem] text-text-body">
                {t("admin.providers.rowKeysLead")}
              </p>
              {caps
                .filter((cap) => !notHere(cap))
                .map((cap) => (
                  <KeyField
                    key={cap}
                    connection={c}
                    cap={cap}
                    last4={c.rows[cap]!.keyLast4}
                    unopenable={c.rows[cap]!.keyUnopenable}
                    label={t("admin.providers.rowKeyOf", {
                      capability: t(`admin.providers.names.${cap}`),
                      connection: c.label,
                    })}
                    ending="admin.providers.rowKeyEnding"
                    onRemove={() => onRemoveKey(cap)}
                  />
                ))}
            </div>
          </details>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
          {label === null && (
            <button
              type="button"
              onClick={() => setLabel(c.label)}
              className={secondaryButtonClass}
            >
              {t("admin.providers.rename")}
            </button>
          )}
          <button
            type="button"
            onClick={onRemove}
            className={dangerGhostButtonClass}
          >
            {t("admin.providers.removeConnection")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className={`${secondaryButtonClass} ml-auto`}
          >
            {t("common.done")}
          </button>
        </div>
      </div>
    </div>
  );
}

const serveChoices: readonly Serves[] = ["off", "all", "pick"];

/** One capability of a connection in its dialog: who its server key serves (with a sealing key only), as a choice of
 * three, and people's own keys where its type takes them. */
function CapabilityLine({
  cap,
  row,
  connection: c,
  view,
  columns,
  notHere,
  endpoint,
  ownOffered,
}: {
  cap: Capability;
  row: ProviderRow;
  connection: ProviderConnection;
  view: ProvidersAdmin;
  columns: string;
  notHere: string | null;
  endpoint: boolean;
  ownOffered: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const change = useChangeConnection();
  const name = t(`admin.providers.names.${cap}`);
  // An endpoint serves by its address; otherwise a key that opens, the row's or the connection's.
  const keyed =
    endpoint ||
    (!!c.keyLast4 && !c.keyUnopenable) ||
    (!!row.keyLast4 && !row.keyUnopenable);
  const set = (rows: { serves?: Serves; own?: boolean }) =>
    change.mutate({ id: c.id, change: { rows: { [cap]: rows } } });
  const note = "col-span-full text-[0.8125rem] text-muted";
  return (
    <div
      role="group"
      aria-labelledby={`${id}-name`}
      className={`grid ${columns} items-center gap-x-3 gap-y-2 border-t border-line px-3 py-2.5`}
    >
      {/* Placed, as the own keys' cell is placed by its row alone: otherwise auto-placement puts the name last. */}
      <p
        id={`${id}-name`}
        className="col-start-1 row-start-1 min-w-0 font-medium text-text"
      >
        {name}
      </p>
      {notHere ? (
        <p className={`${note} text-text-body`}>{notHere}</p>
      ) : (
        <>
          {view.sealing && (
            <div
              role="radiogroup"
              aria-label={t("admin.providers.servesFor", { capability: name })}
              className="col-span-full row-start-2 flex rounded-[10px] border border-line bg-bg p-0.5 sm:col-span-1 sm:col-start-2 sm:row-start-1"
            >
              {serveChoices.map((s) => (
                <label
                  key={s}
                  className="flex min-h-10 flex-1 cursor-pointer items-center justify-center rounded-[8px] px-3 text-sm whitespace-nowrap text-text-body has-checked:bg-raised has-checked:font-medium has-checked:text-text has-disabled:cursor-not-allowed has-disabled:opacity-40 has-focus-visible:outline-2 has-focus-visible:outline-accent"
                >
                  <input
                    type="radio"
                    name={`${id}-serves`}
                    value={s}
                    checked={row.serves === s}
                    // Without a key only "off" can be chosen, so a row left serving after its key went can still be switched off.
                    disabled={change.isPending || (!keyed && s !== "off")}
                    onChange={() => set({ serves: s })}
                    className="sr-only"
                  />
                  {t(`admin.providers.serveShort.${s}`)}
                </label>
              ))}
            </div>
          )}
          <div className="col-start-2 row-start-1 flex justify-center sm:col-start-auto">
            {!endpoint && ownOffered ? (
              <label className="flex min-h-11 items-center gap-2 text-sm text-text">
                <input
                  type="checkbox"
                  aria-label={t("admin.providers.ownAllowedFor", {
                    capability: name,
                  })}
                  checked={row.own}
                  disabled={change.isPending}
                  onChange={(e) => set({ own: e.target.checked })}
                  className="size-5 shrink-0 accent-accent"
                />
                <span aria-hidden="true" className="sm:hidden">
                  {t("admin.providers.ownKeys")}
                </span>
              </label>
            ) : (
              <span aria-hidden="true" className="text-muted">
                –
              </span>
            )}
          </div>
          {view.sealing && !keyed && (
            <p className={note}>{t("admin.providers.needsKey")}</p>
          )}
          {!view.sealing && endpoint && (
            <p className={`${note} flex gap-2`}>
              <Info aria-hidden="true" className="mt-0.5 size-4 flex-none" />
              {t("admin.providers.waitsForSealing")}
            </p>
          )}
          {endpoint ? (
            <p className={note}>{t("admin.providers.notForEndpoint")}</p>
          ) : (
            // Own keys for semantic search are TensorX's alone in this version.
            !ownOffered &&
            cap === "embeddings" && (
              <p className={note}>{t("admin.providers.ownTensorxOnly")}</p>
            )
          )}
          {change.isError && (
            <div className="col-span-full">
              <FormError>{errorText(change.error)}</FormError>
            </div>
          )}
        </>
      )}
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
  ending:
    | "admin.providers.keyEnding"
    | "admin.providers.tokenEnding"
    | "admin.providers.rowKeyEnding";
  onRemove(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSaveProviderKey();
  const [key, setKey] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (key.trim())
      save.mutate(
        { id: connection.id, cap, key: key.trim() },
        { onSuccess: () => setKey("") },
      );
  };
  return (
    <div className="flex flex-col gap-2">
      {last4 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.875rem] text-text">
            {t(ending, { last4 })}
          </span>
          {unopenable && (
            <span className="text-[0.875rem] text-danger">
              {t("admin.providers.unopenableKey")}
            </span>
          )}
          <button
            type="button"
            onClick={onRemove}
            className={dangerGhostButtonClass}
          >
            {cap
              ? t("admin.providers.useConnections")
              : t("admin.providers.removeKey")}
          </button>
        </div>
      )}
      {(!last4 || unopenable) && (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className={`${labelClass} basis-full`}>
            {label}
          </label>
          <input
            id={id}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            {...keyInputProps}
            className={`${inputClass} min-w-0 flex-1 basis-48 font-mono`}
          />
          <button
            type="submit"
            disabled={save.isPending || !key.trim()}
            className={secondaryButtonClass}
          >
            {cap ? t("admin.providers.set") : t("admin.providers.saveKey")}
          </button>
        </form>
      )}
      {save.isError && <FormError>{errorText(save.error)}</FormError>}
    </div>
  );
}

const validKeepAlive = (text: string) =>
  text.trim() !== "" &&
  Number.isInteger(Number(text)) &&
  Number(text) >= 0 &&
  Number(text) <= 60;

/** An Ollama connection's semantic search: the Qwen3-Embedding size it embeds with, and how many minutes Ollama keeps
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
  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setSaved(false);
      set(value);
    };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    change.mutate(
      {
        id: c.id,
        change: { ollamaModel: model, keepAliveMinutes: Number(keepAlive) },
      },
      { onSuccess: () => setSaved(true) },
    );
  };
  return (
    <form
      onSubmit={submit}
      aria-label={t("admin.providers.ollamaSettings")}
      className="flex flex-col gap-3"
    >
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
          aria-describedby={
            valid ? `${id}-keep-hint` : `${id}-keep-hint ${id}-keep-error`
          }
          onChange={(e) => edit(setKeepAlive)(e.target.value)}
          className={`${inputClass} w-36`}
        />
        <p id={`${id}-keep-hint`} className="text-sm text-muted">
          {t("admin.providers.keepAliveHint")}
        </p>
        {!valid && (
          <p
            id={`${id}-keep-error`}
            role="alert"
            className="text-sm text-danger"
          >
            {t("admin.providers.keepAliveRange")}
          </p>
        )}
      </div>
      {change.isError && <FormError>{errorText(change.error)}</FormError>}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={change.isPending || !valid}
          className={accentButtonClass}
        >
          {t("admin.providers.save")}
        </button>
        {saved && (
          <span className="text-sm text-muted">
            {t("admin.providers.saved")}
          </span>
        )}
      </div>
    </form>
  );
}

/** The price groups as a reference (§7), folded away: which curated models each holds; those above the server keys' reach dimmed. */
function PriceGroups({
  groups,
  max,
}: {
  groups: Record<PriceGroup, string[]>;
  max: PriceGroup | null;
}) {
  const { t } = useTranslation();
  const reach = max ? priceGroups.indexOf(max) : priceGroups.length - 1;
  return (
    <details className="group flex flex-col gap-3 border-t border-line pt-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-text focus-visible:outline-2 focus-visible:outline-accent">
        <ChevronRight
          aria-hidden="true"
          className="size-4 flex-none text-muted transition-transform group-open:rotate-90"
        />
        {t("admin.providers.priceGroups")}
      </summary>
      <p className="mt-2 text-text-body">
        {t("admin.providers.priceGroupsLead")}
      </p>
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
            <tr
              key={g}
              className={`border-t border-line ${i > reach ? "opacity-50" : ""}`}
            >
              <th
                scope="row"
                className="py-2 pr-3 align-top font-medium text-text"
              >
                {t(`admin.providers.groups.${g}`)}
              </th>
              <td className="py-2 text-text-body">
                {groups[g]?.join(", ") || "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Add connection (§5): a type, a label, and for an endpoint its address; its dialog opens after, for the key and what it serves. */
function AddDialog({
  types,
  connections,
  onClose,
  onAdded,
}: {
  types: ProviderType[];
  connections: readonly ProviderConnection[];
  onClose(): void;
  onAdded(id: string): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onClose);
  const add = useAddConnection();
  const [type, setType] = useState(types[0]);
  const [label, setLabel] = useState(types[0]?.name ?? "");
  const [address, setAddress] = useState("");
  // A keyed type's connection without a key (the one each AI type starts with) takes the key: a second one would only
  // stand beside it in every list.
  const keyless =
    type && !type.endpoint
      ? connections.find(
          (c) => c.type === type.id && !c.keyLast4 && !c.keyUnopenable,
        )
      : undefined;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!type || !label.trim() || (type.endpoint && !address.trim())) return;
    add.mutate(
      {
        type: type.id,
        label: label.trim(),
        ...(type.endpoint ? { endpoint: address.trim() } : {}),
      },
      {
        onSuccess: (added) => {
          onClose();
          onAdded(added.id);
        },
      },
    );
  };
  return (
    <div className={dialogFrame}>
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        className={dialogClass}
      >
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
          <input
            id={`${id}-label`}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            className={inputClass}
          />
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
        {keyless && (
          <p
            role="note"
            className="flex flex-wrap items-center gap-2 rounded-[12px] border border-line p-3 text-sm text-text-body"
          >
            <Info aria-hidden="true" className="size-4 flex-none text-muted" />
            <span className="min-w-0 flex-[1_1_12rem]">
              {t("admin.providers.keylessExists", { label: keyless.label })}
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onAdded(keyless.id);
              }}
              className={secondaryButtonClass}
            >
              {t("admin.providers.openExisting", { label: keyless.label })}
            </button>
          </p>
        )}
        {add.isError && <FormError>{errorText(add.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={secondaryButtonClass}
          >
            {t("common.cancel")}
          </button>
          <button
            type="submit"
            disabled={
              add.isPending ||
              !label.trim() ||
              (type?.endpoint && !address.trim())
            }
            className={accentButtonClass}
          >
            {t("admin.providers.addAction")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Asks before a step that can't be undone, as LlmSection's RemoveDialog. */
function ConfirmDialog({
  title,
  text,
  action,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  action: string;
  pending: boolean;
  error: unknown;
  onConfirm(): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  return (
    <div className={dialogFrame}>
      <div
        ref={dialog}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
        className={dialogClass}
      >
        <h2 id={`${id}-title`} className="text-lg font-bold text-text">
          {title}
        </h2>
        <p id={`${id}-text`} className="text-text-body">
          {text}
        </p>
        {error != null && <FormError>{errorText(error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className={secondaryButtonClass}
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className={dangerButtonClass.replace("min-h-12", "min-h-11")}
          >
            {action}
          </button>
        </div>
      </div>
    </div>
  );
}

function RemoveConnectionDialog({
  connection,
  onClose,
}: {
  connection: ProviderConnection;
  onClose(): void;
}) {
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
function RemoveKeyDialog({
  connection,
  cap,
  onClose,
}: {
  connection: ProviderConnection;
  cap?: Capability;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const remove = useRemoveProviderKey();
  const capability = cap ? t(`admin.providers.names.${cap}`) : "";
  return (
    <ConfirmDialog
      title={
        cap
          ? t("admin.providers.removeRowKeyTitle", {
              capability,
              connection: connection.label,
            })
          : t("admin.providers.removeKeyTitle", {
              connection: connection.label,
            })
      }
      text={
        cap
          ? t("admin.providers.removeRowKeyText", { capability })
          : t("admin.providers.removeKeyText")
      }
      action={t("admin.providers.remove")}
      pending={remove.isPending}
      error={remove.isError ? remove.error : null}
      onConfirm={() =>
        remove.mutate({ id: connection.id, cap }, { onSuccess: onClose })
      }
      onClose={onClose}
    />
  );
}
