// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { Globe, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { api, call, HttpError } from "../../api/client";
import { errorText } from "../../api/error-text";
import {
  addFetchSite,
  confirmSource,
  editFetchSite,
  fetchSitesKey,
  parseHost,
  parsePrefix,
  removeFetchSite,
  setFetchAnyHost,
  useFetchSites,
  useSourceConfirmation,
  type FetchSiteRequest,
  type FetchSitesView,
  type FetchSiteView,
} from "../../api/fetchSites";
import { fetchLogUrl, myFetchesUrl } from "../../api/paths";
import { sessionQuery } from "../../api/publications";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import type { DataItem } from "../../components/list/items";
import { StatusPill } from "../../components/list/ListRow";
import ListView from "../../components/list/ListView";
import { useDialog } from "../../hooks/useDialog";
import { formatLocale } from "../../i18n/i18n";
import { setMayFetch } from "../MayFetch";
import { Section } from "./Section";

/** The most headers a site sends (§3.1). */
const maxHeaders = 8;

const textareaClass = `${inputClass.replace("h-12", "min-h-24")} py-2 font-mono`;
/** Cancel and Save at their own width, right-aligned (UX package spec §11.8). */
const saveButtonClass = primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11");
/** A caution in plain sight: yellow, not grey small print (§11.8). */
const cautionClass = "flex gap-2 rounded-[12px] border border-warning/40 bg-warning/10 p-3 text-sm text-text";

/** "Matches a.data.gv.at and b.c.data.gv.at, not data.gv.at" for a wildcard host (UX #6); nothing for another. */
function matches(t: TFunction, host: string): string | null {
  const base = host.trim().toLowerCase();
  if (!base.startsWith("*.") || base.length < 3) return null;
  return t("settings.fetching.matches", { name: base.slice(2) });
}

/** A value shown by its last four characters (none for a short one), read as "key ending in 3 f 2 a" (§6.4). */
function Masked({ lastFour, glyph }: { lastFour: string; glyph: string }) {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden="true">
        {glyph}
        {lastFour}
      </span>
      <span className="sr-only">{lastFour ? t("settings.fetching.keyEnding", { characters: [...lastFour].join(" ") }) : t("settings.fetching.keyHidden")}</span>
    </>
  );
}

/** The usage line (UX #4): her fetches in the last 7 days, and the last one's app and vault. */
function usage(t: TFunction, site: FetchSiteView): string {
  if (Number(site.uses) === 0) return t("settings.fetching.none90");
  const recent = Number(site.recentUses);
  const count = recent === 0 ? t("settings.fetching.none7") : t("settings.fetching.recent", { count: recent, n: recent.toLocaleString(formatLocale()) });
  if (!site.lastApp) return count;
  return site.lastVault
    ? t("settings.fetching.lastByIn", { usage: count, app: site.lastApp, vault: site.lastVault })
    : t("settings.fetching.lastBy", { usage: count, app: site.lastApp });
}

/** An app a refusal's link names (`key-<id>`, `app-<id>`), as the row ids of Access name it. */
type AppRef = { kind: "keys" | "connections"; id: string };
type Opened = { site?: FetchSiteView; hosts: string[]; prefixes: string; app?: AppRef };

function appRef(given: string | null): AppRef | undefined {
  const match = /^(key|app)-([A-Za-z0-9_-]{1,64})$/.exec(given ?? "");
  return match ? { kind: match[1] === "key" ? "keys" : "connections", id: match[2] } : undefined;
}

/**
 * The dialog a link (§6.2) opens: its host, and its prefix where it parses; none for a host that doesn't, nor for a
 * wildcard: the server's refusals never link one, and a link that does may be an agent's way to every host under a
 * suffix anyone can register (audit 0.8.0, L8-16). She can still type one herself. With `app`, the app whose refusal
 * it was, to allow in the same window (allow in one step design §3).
 */
function linked(add: string | null, path: string | null, app: string | null): Opened | null {
  const host = parseHost(add ?? "");
  return host && !host.startsWith("*.") ? { hosts: [host], prefixes: parsePrefix(path ?? "") ?? "", app: appRef(app) } : null;
}

/** The linked app as her list of keys or connections has it; undefined while that is asked, null for none of hers. */
type LinkedApp = AppRef & { name: string; mayFetch: boolean };
function useLinkedApp(ref: AppRef | undefined): LinkedApp | null | undefined {
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")), enabled: ref?.kind === "keys" });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")), enabled: ref?.kind === "connections" });
  if (!ref) return null;
  const list = ref.kind === "keys" ? keys : connections;
  if (list.isPending) return undefined;
  const row = list.data?.find((r) => r.id === ref.id && !r.revokedAt);
  return row ? { ...ref, name: row.name, mayFetch: row.mayFetch === true } : null;
}

/** "*.data.gv.at" holds a.data.gv.at, not data.gv.at; a port is part of the host. */
const holds = (site: string, host: string) => site === host || (site.startsWith("*.") && host.endsWith(site.slice(1)));

/**
 * What already lets her agents fetch from a link's host and prefix: one of her sites (no prefixes, or one the link's
 * starts with), or any public site; null where the window has to add a site. The server decides again at every fetch.
 */
function covering(view: FetchSitesView, host: string, prefix: string | undefined): { site: FetchSiteView } | { anyHost: true } | null {
  const site = view.sites.find((s) => s.hosts.some((h) => holds(h, host)) && (s.prefixes.length === 0 || (prefix !== undefined && s.prefixes.some((p) => prefix.startsWith(p)))));
  if (site) return { site };
  return view.anyHostOffered && view.anyHost ? { anyHost: true } : null;
}

/**
 * What a link or a button opened (allow in one step design §3): from an app's refusal, one window that lets the app
 * fetch and, where her sites don't cover the host yet, adds the site in the same Allow; otherwise the site dialog. A link
 * naming an app that isn't hers, or is gone, opens the site dialog alone.
 */
function Opening({ opened, view, onDone, fallback }: { opened: Opened; view: FetchSitesView | undefined; onDone(): void; fallback(): HTMLElement | null }) {
  const app = useLinkedApp(opened.app);
  if (opened.app && (app === undefined || !view)) return null;
  const host = opened.hosts[0];
  const covered = app && view ? covering(view, host, lines(opened.prefixes)[0]) : null;
  if (app && covered) return <AppDialog app={app} host={host} covered={covered} onDone={onDone} fallback={fallback} />;
  return (
    <SiteDialog
      key={opened.site?.id ?? `new:${opened.hosts.join(" ")}:${opened.prefixes}`}
      opened={opened}
      app={app && !app.mayFetch ? app : undefined}
      onDone={onDone}
      fallback={fallback}
    />
  );
}

/** The window for an app whose site is already hers: what covers the host, what allowing the app means, and Allow. */
function AppDialog({
  app,
  host,
  covered,
  onDone,
  fallback,
}: {
  app: LinkedApp;
  host: string;
  covered: NonNullable<ReturnType<typeof covering>>;
  onDone(): void;
  fallback(): HTMLElement | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onDone, fallback);
  const queryClient = useQueryClient();
  const allow = useMutation({
    mutationFn: () => setMayFetch(app.kind, app.id, true),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: [app.kind] });
      onDone();
    },
  });
  // Allowed by now, whether here or in another tab: nothing left to do.
  const already = app.mayFetch && !allow.isPending;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {t("settings.fetching.allowApp.title", { app: app.name, host })}
        </h2>
        <p className="text-text-body">
          {"anyHost" in covered
            ? t("settings.fetching.allowApp.anyHost", { host })
            : t(covered.site.headers.length > 0 ? "settings.fetching.allowApp.knownWithKey" : "settings.fetching.allowApp.knownNoKey", { site: titleOf(covered.site) })}
        </p>
        {already ? (
          <>
            <p role="status" className="text-text">
              {t("settings.fetching.allowApp.already", { app: app.name, host })}
            </p>
            <div className="flex justify-end">
              <button type="button" data-autofocus onClick={onDone} className={secondaryButtonClass}>
                {t("common.done")}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-text-body">{t("settings.fetching.allowApp.also", { app: app.name })}</p>
            {allow.isError && <FormError>{errorText(allow.error)}</FormError>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onDone} className={secondaryButtonClass}>
                {t("common.cancel")}
              </button>
              <button type="button" data-autofocus disabled={allow.isPending} onClick={() => allow.mutate()} className={saveButtonClass}>
                {t("settings.fetching.allowApp.allow")}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Settings › External › Web fetching (UX package spec §11.8, named sources and curl design §6.1): the sites her agents
 * may fetch from, each with or without a key, and where the server offers it, any public site. Only where the server
 * fetches at all. Add and Edit open a dialog; a link (`?add=<host>&path=<prefix>`, §6.2, the way in from curl's refusal)
 * opens it filled in, and nothing is saved until Save.
 */
export default function Fetching() {
  const { t } = useTranslation();
  const curl = useQuery({
    ...sessionQuery,
    select: (s) => s.curlEnabled === true,
  }).data;
  const sites = useFetchSites(curl === true);
  const queryClient = useQueryClient();
  const headingId = useId();
  const [params, setParams] = useSearchParams();
  const add = params.get("add");
  const path = params.get("path");
  const app = params.get("app");
  const confirm = params.get("confirm");
  const [opened, setOpened] = useState<Opened | null>(() => linked(add, path, app));
  // A link followed while the page is open (a refusal's link in a note, say) opens the dialog too.
  useEffect(() => {
    const target = linked(add, path, app);
    if (target) setOpened(target);
  }, [add, path, app]);
  const [refocus, setRefocus] = useState(false);
  const addId = `${headingId}-add`;
  const remove = useMutation({
    mutationFn: (site: FetchSiteView) => removeFetchSite(site.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: fetchSitesKey });
      setRefocus(true);
    },
  });
  const anyHost = useMutation({
    mutationFn: setFetchAnyHost,
    onSuccess: (view) => queryClient.setQueryData(fetchSitesKey, view),
  });

  const view = sites.data;
  // The removed row and its question are gone: "Add a site…" takes the focus.
  useEffect(() => {
    if (!refocus) return;
    document.getElementById(addId)?.focus();
    setRefocus(false);
  }, [refocus, view, addId]);

  const close = () => {
    setOpened(null);
    if (params.has("add") || params.has("path") || params.has("app")) {
      // A confirmation the dialog was opened from stays, to be confirmed with the site now allowed.
      const kept = new URLSearchParams(params);
      kept.delete("add");
      kept.delete("path");
      kept.delete("app");
      setParams(kept, { replace: true });
    }
  };

  return (
    <Section title={t("settings.fetching.title")}>
      <p className="text-text-body">
        <Trans i18nKey="settings.fetching.intro" components={{ log: <Link to={myFetchesUrl} className="text-accent underline" /> }} />
      </p>
      <p role="note" className={cautionClass}>
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 flex-none text-warning" />
        <span>
          <Trans i18nKey="settings.fetching.caution" components={{ strong: <strong className="font-semibold" /> }} />
        </span>
      </p>
      {confirm && <SourceConfirm path={confirm} onDone={() => setParams({}, { replace: true })} />}
      {sites.isError && <FormError>{errorText(sites.error)}</FormError>}
      {view?.unopenable && <p className="text-text">{t("settings.fetching.unopenable")}</p>}
      {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
      {view && (
        <ListView
          title={t("settings.fetching.listTitle")}
          things={t("settings.fetching.things")}
          empty={t("settings.fetching.empty")}
          action={
            <button id={addId} type="button" onClick={() => setOpened({ hosts: [], prefixes: "" })} className={secondaryButtonClass}>
              {t("settings.fetching.add")}
            </button>
          }
          items={view.sites.map((site) => siteItem(t, site, () => setOpened({ site, hosts: site.hosts, prefixes: site.prefixes.join("\n") }), () => remove.mutate(site)))}
        />
      )}
      {view?.anyHostOffered && (
        <div className="flex flex-col gap-1">
          <label className="flex min-h-11 cursor-pointer items-center gap-2 text-text">
            <input
              type="checkbox"
              role="switch"
              checked={anyHost.isPending ? anyHost.variables : view.anyHost}
              disabled={anyHost.isPending}
              onChange={(e) => anyHost.mutate(e.target.checked)}
              aria-describedby={`${headingId}-any-hint`}
              className="size-5 shrink-0 accent-accent"
            />
            {t("settings.fetching.anyHost")}
          </label>
          <p id={`${headingId}-any-hint`} className="text-sm text-muted">
            {t("settings.fetching.anyHostHint")}
          </p>
          {anyHost.isError && <FormError>{errorText(anyHost.error)}</FormError>}
        </div>
      )}
      {opened && <Opening opened={opened} view={view} onDone={close} fallback={() => document.getElementById(addId)} />}
    </Section>
  );
}

/**
 * The confirmation a refusal links to (`?confirm=<path>`, audit 0.8.0, D5): a named source another user last changed runs
 * with her sites and keys only once she has seen what it fetches where and confirmed it, once per version. The host is
 * shown large, as the one value that decides where her key goes; the link may be an agent's.
 */
function SourceConfirm({ path, onDone }: { path: string; onDone(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const source = useSourceConfirmation(path);
  const queryClient = useQueryClient();
  const confirm = useMutation({
    mutationFn: (version: string) => confirmSource(path, version),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["fetch-source", path] }),
  });
  const view = source.data;
  // The server's reading of the URL, never one of the page's own: the host decides where her key goes.
  const host = view?.host ?? null;
  const site = view?.site;
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface-2 p-3">
      <h3 id={`${id}-title`} className="font-semibold text-text">
        {t("settings.fetching.confirm.title")}
      </h3>
      {source.isPending && <p className="text-sm text-muted">{t("settings.fetching.confirm.loading")}</p>}
      {source.isError && <FormError>{errorText(source.error)}</FormError>}
      {view && (
        <>
          <p className="text-text-body">
            {view.byOther ? (
              <Trans
                i18nKey="settings.fetching.confirm.byOther"
                values={{ who: view.changedBy, path: view.path }}
                components={{ who: <span className="font-semibold" />, path: <span className="font-mono break-all" /> }}
              />
            ) : (
              <Trans i18nKey="settings.fetching.confirm.own" values={{ path: view.path }} components={{ path: <span className="font-mono break-all" /> }} />
            )}
          </p>
          <dl className="flex flex-col gap-2">
            <div>
              <dt className={labelClass}>{t("settings.fetching.confirm.fetchesFrom")}</dt>
              <dd className="font-mono text-lg break-all text-text">{host ?? t("settings.fetching.confirm.noUrl")}</dd>
              {view.url && <dd className="font-mono text-sm break-all text-text-body">{view.url}</dd>}
            </div>
            <div>
              <dt className={labelClass}>{t("settings.fetching.confirm.with")}</dt>
              <dd className="text-text-body">
                {!host ? (
                  t("settings.fetching.confirm.nothing")
                ) : !site ? (
                  <>
                    {t("settings.fetching.confirm.noSite")}{" "}
                    <Link to={`?${new URLSearchParams({ confirm: path, add: host })}`} className="text-accent underline">
                      {t("settings.fetching.confirm.allow", { host })}
                    </Link>
                  </>
                ) : site.anyHost ? (
                  t("settings.fetching.confirm.anyHost")
                ) : (
                  <>
                    {site.label ? `${site.label} (${site.hosts.join(", ")})` : site.hosts.join(", ")}
                    {site.headers.length === 0
                      ? `, ${t("settings.fetching.confirm.noKey")}`
                      : site.headers.map((h) => (
                          <span key={h.name} className="font-mono">
                            {`, ${h.name} ${h.prefix ? `${h.prefix} ` : ""}`}
                            <Masked lastFour={h.lastFour} glyph="…" />
                          </span>
                        ))}
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt className={labelClass}>{t("settings.fetching.confirm.writesInto")}</dt>
              <dd className="font-mono break-all text-text-body">
                {view.target ?? <span className="font-sans">{t("settings.fetching.confirm.agentOutput")}</span>}
              </dd>
            </div>
          </dl>
          {view.problems.length > 0 && (
            <ul className="text-sm text-text">
              {view.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          {confirm.isError && <FormError>{errorText(confirm.error)}</FormError>}
          {view.confirmed || confirm.isSuccess ? (
            <>
              <p role="status" className="text-text">
                {t("settings.fetching.confirm.confirmed")}
              </p>
              <button type="button" onClick={onDone} className={`${secondaryButtonClass} self-start`}>
                {t("common.done")}
              </button>
            </>
          ) : (
            view.byOther && (
              <div className="flex gap-2">
                <button type="button" onClick={onDone} className={secondaryButtonClass}>
                  {t("common.cancel")}
                </button>
                {host && (
                  <button type="button" disabled={confirm.isPending} onClick={() => confirm.mutate(view.version)} className={primaryButtonClass}>
                    {t("settings.fetching.confirm.confirm")}
                  </button>
                )}
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

/** A site's name, else its hosts: the row's title (UX package spec §11.8). */
const titleOf = (site: FetchSiteView) => site.label ?? site.hosts.join(", ");

/**
 * A site as a row (UX package spec §10.5): its name, or its hosts in mono, its key as a badge by its last four, the usage
 * line with the fetch log of the last fetch's vault, Edit…, and the remove icon, confirmed in the row.
 */
function siteItem(t: TFunction, site: FetchSiteView, onEdit: () => void, onRemove: () => void): DataItem {
  const wildcards = site.hosts.flatMap((h) => matches(t, h) ?? []);
  return {
    id: site.id,
    icon: Globe,
    mono: !site.label,
    title: titleOf(site),
    meta: [site.label ? site.hosts.join(", ") : "", site.prefixes.join(" "), ...wildcards, usage(t, site)].filter(Boolean).join(" · "),
    searchText: [site.hosts.join(" "), ...site.headers.map((h) => `${h.name} ${h.prefix}`)].join(" "),
    // Her own entries there, which she may see in any vault she has (§6.1); the server names none she no longer has.
    ...(site.lastVault ? { link: { label: t("settings.fetching.fetchLog"), to: fetchLogUrl(site.lastVault), ariaLabel: t("settings.fetching.fetchLogOf", { vault: site.lastVault }) } } : {}),
    badge: (
      <span className="flex flex-none flex-wrap gap-1">
        {site.headers.length === 0 ? (
          <StatusPill label={t("settings.fetching.noKey")} tone="neutral" />
        ) : (
          site.headers.map((h) => (
            <span key={h.id} className="rounded-full bg-raised px-2.5 py-0.5 font-mono text-[0.75rem] text-text-body">
              {h.prefix || h.name} <Masked lastFour={h.lastFour} glyph="…" />
            </span>
          ))
        )}
      </span>
    ),
    primaryAction: { label: t("settings.fetching.edit"), onSelect: onEdit },
    removal: {
      label: t("settings.fetching.removeSite", { site: titleOf(site) }),
      consequence: [
        t("settings.fetching.noLonger", { hosts: site.hosts.join(", ") }),
        ...(site.headers.length > 0 ? [t("settings.fetching.keyDeleted")] : []),
        t("settings.fetching.pointBack"),
      ].join(" "),
      run: onRemove,
    },
  };
}

/** A header in the dialog: `id` and `lastFour` for a saved one, whose value stays unless `replacing` brings a new one. */
type Row = {
  key: number;
  id?: string;
  name: string;
  prefix: string;
  value: string;
  lastFour?: string;
  replacing: boolean;
};

/**
 * How the key is sent: as `Authorization: Bearer …`, as `Authorization: Basic …` made of a user name and password, or
 * as headers of her own (up to eight, for a service that wants two). The server sends headers only; a key in the query
 * would land in the fetch log's URLs.
 */
type Mode = "bearer" | "basic" | "custom";
const MODES: readonly Mode[] = ["bearer", "custom", "basic"];

let nextKey = 0;
const authRow = (scheme: string): Row => ({ key: nextKey++, name: "Authorization", prefix: scheme, value: "", replacing: false });
const isAuth = (row: Row, scheme: string) => row.name.trim().toLowerCase() === "authorization" && row.prefix.trim() === scheme;
const modeOf = (rows: Row[]): Mode =>
  rows.length === 0 || (rows.length === 1 && isAuth(rows[0], "Bearer")) ? "bearer" : rows.length === 1 && isAuth(rows[0], "Basic") ? "basic" : "custom";
const saved = (row: Row) => row.id !== undefined && !row.replacing;
/** `user:password` in Base64, of its UTF-8 bytes, as RFC 7617 sends it. */
const basicValue = (user: string, password: string) => btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)));
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
/** Hosts as typed or pasted: one or several, apart by spaces, commas or lines. */
const hostsIn = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/**
 * What a refusal of the site is about, by the server's code (`InvalidSiteException`), never its wording: its prefixes,
 * its hosts (a host that isn't one, too many or none, one already in another site), or the kept values an edit that
 * gains a host must be given again, all of them; null for the rest.
 */
function refusalOf(error: unknown): "hosts" | "prefixes" | "values-again" | null {
  if (!(error instanceof HttpError) || error.status !== 400) return null;
  return error.code === "hosts" || error.code === "prefixes" || error.code === "values-again" ? error.code : null;
}
const fieldOf = (error: unknown) => {
  const refusal = refusalOf(error);
  return refusal === "values-again" ? null : refusal;
};

/**
 * Add or Edit (§11.8, §6.1), as a dialog: the name first, the hosts as tokens, the paths behind a disclosure, then the
 * key and how it is sent, the warning that the server's admin can read it, and what an agent sends, live. A saved value
 * shows masked with Replace, never itself; an edit sends its id back.
 */
function SiteDialog({ opened, app, onDone, fallback }: { opened: Opened; app?: LinkedApp; onDone(): void; fallback(): HTMLElement | null }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLFormElement>(onDone, fallback);
  const queryClient = useQueryClient();
  const site = opened.site;
  const [label, setLabel] = useState(site?.label ?? "");
  const [hosts, setHosts] = useState<string[]>(opened.hosts);
  const [draft, setDraft] = useState("");
  const [prefixes, setPrefixes] = useState(opened.prefixes);
  const [pathsOpen, setPathsOpen] = useState(opened.prefixes.trim() !== "");
  const [rows, setRows] = useState<Row[]>(() =>
    (site?.headers ?? []).map((h) => ({
      key: nextKey++,
      id: h.id,
      name: h.name,
      prefix: h.prefix,
      value: "",
      lastFour: h.lastFour,
      replacing: false,
    })),
  );
  const [mode, setMode] = useState<Mode>(() => modeOf(rows));
  const [basic, setBasic] = useState({ user: "", password: "" });
  const [valueError, setValueError] = useState<{
    keys: number[];
    text: string;
  } | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus === null) return;
    document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const valueId = (row: Row) => `${id}-value-${row.key}`;
  const nameId = (row: Row) => `${id}-name-${row.key}`;
  const hostsId = `${id}-hosts`;
  const change = (key: number, patch: Partial<Row>) => setRows((before) => before.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const replace = (row: Row) => {
    change(row.key, { replacing: true });
    setFocus(valueId(row));
  };
  /** The hosts to save: the tokens, and what is still in the field. */
  const allHosts = [...new Set([...hosts, ...hostsIn(draft)])];

  // Saved once: where allowing the app then fails, Allow again asks for the app alone, never a second site.
  const siteSaved = useRef(false);
  const save = useMutation({
    mutationFn: async (body: FetchSiteRequest) => {
      if (!siteSaved.current) {
        await (site ? editFetchSite(site.id, body) : addFetchSite(body));
        siteSaved.current = true;
      }
      // Switched on in her session, it gives the app its slot of her fetch key (ADR 0071).
      if (app) await setMayFetch(app.kind, app.id, true);
    },
    onSuccess: async () => {
      // A confirmation open beside the dialog shows the site it now runs with.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: fetchSitesKey }),
        queryClient.invalidateQueries({ queryKey: ["fetch-source"] }),
        ...(app ? [queryClient.invalidateQueries({ queryKey: [app.kind] })] : []),
      ]);
      onDone();
    },
    onError: (error) => {
      const field = fieldOf(error);
      if (field === "prefixes") setPathsOpen(true);
      if (field) return setFocus(field === "hosts" ? hostsId : `${id}-prefixes`);
      // The server asks for every value kept from before (`FetchSites.Build`): the rows not replaced yet.
      const asked = refusalOf(error) === "values-again" ? rows.filter(saved) : [];
      if (asked.length === 0) return;
      setRows((before) => before.map((r) => (asked.some((a) => a.key === r.key) ? { ...r, replacing: true } : r)));
      setValueError({ keys: asked.map((r) => r.key), text: errorText(error) });
      setFocus(valueId(asked[0]));
    },
  });

  const sent = rows.filter((r) => r.id !== undefined || r.value !== "");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setValueError(null);
    setHosts(allHosts);
    setDraft("");
    save.mutate({
      hosts: allHosts,
      prefixes: lines(prefixes),
      label: label.trim() || null,
      headers: sent.map((r) => ({
        ...(r.id !== undefined && { id: r.id }),
        name: r.name.trim(),
        prefix: r.prefix.trim(),
        ...(r.value !== "" && { value: r.value }),
      })),
    });
  };

  /** Another way of sending drops a key that was sent the old way; Custom header takes the headers as they are. */
  const switchTo = (to: Mode) => {
    setMode(to);
    setValueError(null);
    setBasic({ user: "", password: "" });
    if (to === "custom") setRows((before) => (before.length > 0 ? before : [{ ...authRow(""), name: "" }]));
    else if (modeOf(rows) !== to) setRows([]);
  };
  const setBasicPart = (patch: Partial<typeof basic>) => {
    const next = { ...basic, ...patch };
    setBasic(next);
    const value = next.user || next.password ? basicValue(next.user, next.password) : "";
    setRows((before) => (before.length > 0 ? before.map((r) => ({ ...r, value })) : [{ ...authRow("Basic"), value }]));
  };
  const addHosts = () => {
    setHosts(allHosts);
    setDraft("");
  };
  const onHostKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    // Enter adds the host; Save saves.
    e.preventDefault();
    addHosts();
  };

  const fieldError = save.isError ? fieldOf(save.error) : null;
  const wildcards = allHosts.flatMap((h) => matches(t, h) ?? []);
  const first = allHosts[0];
  const title = app
    ? t("settings.fetching.allowApp.title", { app: app.name, host: opened.hosts[0] })
    : site
      ? t("settings.fetching.dialog.editTitle", { site: titleOf(site) })
      : t("settings.fetching.dialog.addTitle");
  const token = rows[0];

  /** The field for a header's new value; described by the server's error when it asked for this one again. */
  const valueField = (row: Row | undefined, labelText: string, onChange: (value: string) => void, fieldId = row ? valueId(row) : `${id}-token`) => {
    const error = row && valueError?.keys.includes(row.key) ? valueError.text : null;
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className={labelClass}>
          {labelText}
        </label>
        <input
          id={fieldId}
          type="password"
          value={row?.value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          className={`${inputClass} font-mono`}
        />
        {error && (
          <p id={`${fieldId}-error`} role="alert" className="text-sm text-text">
            {error}
          </p>
        )}
      </div>
    );
  };
  /** A saved value: masked, with Replace, which opens the field for a new one. */
  const kept = (row: Row, what: string, replaceLabel?: string) => (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-text">
        {what} <span className="font-mono"><Masked lastFour={row.lastFour ?? ""} glyph="••••" /></span>
      </p>
      <button type="button" onClick={() => replace(row)} aria-label={replaceLabel} className={secondaryButtonClass}>
        {t("settings.fetching.dialog.replace")}
      </button>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
      <form
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onSubmit={submit}
        className="flex max-h-full w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-[14px] border border-line bg-surface-2 p-5"
      >
        <h2 id={`${id}-title`} className="text-lg font-bold break-words text-text">
          {title}
        </h2>
        {app && <p className="text-text-body">{t("settings.fetching.allowApp.also", { app: app.name })}</p>}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-label`} className={labelClass}>
            {t("settings.fetching.dialog.name")}
          </label>
          <input
            id={`${id}-label`}
            data-autofocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            aria-describedby={`${id}-label-hint`}
            autoComplete="off"
            className={inputClass}
          />
          <p id={`${id}-label-hint`} className="text-sm text-muted">
            {t("settings.fetching.dialog.nameHint")}
          </p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={hostsId} className={labelClass}>
            {t("settings.fetching.dialog.hosts")}
          </label>
          <ul aria-label={t("settings.fetching.dialog.hostsList")} className="flex flex-wrap gap-1.5 empty:hidden">
            {hosts.map((h) => (
              <li key={h} className="flex items-center gap-1 rounded-full bg-raised py-0.5 pr-0.5 pl-3 text-sm text-text">
                <span className="font-mono break-all">{h}</span>
                <button
                  type="button"
                  aria-label={t("settings.fetching.dialog.removeHost", { host: h })}
                  onClick={() => {
                    setHosts((before) => before.filter((x) => x !== h));
                    setFocus(hostsId);
                  }}
                  className="flex size-8 flex-none items-center justify-center rounded-full text-muted hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <X aria-hidden="true" className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          <input
            id={hostsId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onHostKey}
            onBlur={addHosts}
            // i18n-ignore: a host name, not words
            placeholder="grafana.example.com"
            aria-invalid={fieldError === "hosts" ? true : undefined}
            aria-describedby={`${id}-hosts-hint${wildcards.length > 0 ? ` ${id}-wildcards` : ""}${fieldError === "hosts" ? ` ${id}-hosts-error` : ""}`}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${inputClass} font-mono`}
          />
          {fieldError === "hosts" && <FieldError id={`${id}-hosts-error`} error={save.error} />}
          <p id={`${id}-hosts-hint`} className="text-sm text-muted">
            <Trans i18nKey="settings.fetching.dialog.hostsHint" components={{ code: <code className="font-mono" /> }} />
          </p>
          {wildcards.length > 0 && (
            <ul id={`${id}-wildcards`} className="text-sm text-muted">
              {wildcards.map((hint) => (
                <li key={hint}>{hint}.</li>
              ))}
            </ul>
          )}
        </div>

        <details open={pathsOpen} onToggle={(e) => setPathsOpen(e.currentTarget.open)} className="rounded-[10px] border border-line">
          <summary className="flex min-h-11 cursor-pointer items-center px-3 text-text focus-visible:outline-2 focus-visible:outline-accent">{t("settings.fetching.dialog.limitPaths")}</summary>
          <div className="flex flex-col gap-1.5 px-3 pb-3">
            <label htmlFor={`${id}-prefixes`} className={labelClass}>
              {t("settings.fetching.dialog.prefixes")}
            </label>
            <textarea
              id={`${id}-prefixes`}
              value={prefixes}
              onChange={(e) => setPrefixes(e.target.value)}
              aria-invalid={fieldError === "prefixes" ? true : undefined}
              aria-describedby={`${id}-prefixes-hint${fieldError === "prefixes" ? ` ${id}-prefixes-error` : ""}`}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              className={textareaClass}
            />
            {fieldError === "prefixes" && <FieldError id={`${id}-prefixes-error`} error={save.error} />}
            <p id={`${id}-prefixes-hint`} className="text-sm text-muted">
              {t("settings.fetching.dialog.prefixesHint")}
            </p>
          </div>
        </details>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-mode`} className={labelClass}>
              {t("settings.fetching.dialog.howSent")}
            </label>
            <select id={`${id}-mode`} value={mode} onChange={(e) => switchTo(e.target.value as Mode)} className={inputClass}>
              {MODES.map((value) => (
                <option key={value} value={value}>
                  {t(`settings.fetching.modes.${value}`)}
                </option>
              ))}
            </select>
          </div>
          {mode === "bearer" &&
            (token && saved(token)
              ? kept(token, t("settings.fetching.dialog.keyOrToken"))
              : valueField(token, t("settings.fetching.dialog.keyOrTokenOptional"), (value) => (token ? change(token.key, { value }) : setRows([{ ...authRow("Bearer"), value }]))))}
          {mode === "basic" &&
            (token && saved(token) ? (
              kept(token, t("settings.fetching.dialog.userAndPassword"))
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={token ? valueId(token) : `${id}-user`} className={labelClass}>
                    {t("settings.fetching.dialog.userName")}
                  </label>
                  <input
                    id={token ? valueId(token) : `${id}-user`}
                    value={basic.user}
                    onChange={(e) => setBasicPart({ user: e.target.value })}
                    aria-invalid={token && valueError?.keys.includes(token.key) ? true : undefined}
                    aria-describedby={token && valueError?.keys.includes(token.key) ? `${id}-basic-error` : undefined}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={`${id}-password`} className={labelClass}>
                    {t("settings.fetching.dialog.password")}
                  </label>
                  <input
                    id={`${id}-password`}
                    type="password"
                    value={basic.password}
                    onChange={(e) => setBasicPart({ password: e.target.value })}
                    autoComplete="off"
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    className={inputClass}
                  />
                </div>
                {token && valueError?.keys.includes(token.key) && (
                  <p id={`${id}-basic-error`} role="alert" className="text-sm text-text">
                    {valueError.text}
                  </p>
                )}
              </>
            ))}
          {mode === "custom" && (
            <>
              {rows.map((row, i) => (
                <fieldset key={row.key} className="flex flex-col gap-2 rounded-[10px] border border-line p-3">
                  <legend className="px-1 text-sm text-text">{t("settings.fetching.dialog.header", { n: (i + 1).toLocaleString(formatLocale()) })}</legend>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={nameId(row)} className={labelClass}>
                      {t("settings.fetching.dialog.name")}
                    </label>
                    <input
                      id={nameId(row)}
                      value={row.name}
                      onChange={(e) => change(row.key, { name: e.target.value })}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor={`${id}-prefix-${row.key}`} className={labelClass}>
                      {t("settings.fetching.dialog.prefix")}
                    </label>
                    <input
                      id={`${id}-prefix-${row.key}`}
                      value={row.prefix}
                      onChange={(e) => change(row.key, { prefix: e.target.value })}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  {saved(row)
                    ? kept(
                        row,
                        t("settings.fetching.dialog.value"),
                        t("settings.fetching.dialog.replaceValueOf", { header: row.name.trim() || t("settings.fetching.dialog.headerN", { n: (i + 1).toLocaleString(formatLocale()) }) }),
                      )
                    : valueField(row, t("settings.fetching.dialog.value"), (value) => change(row.key, { value }))}
                  <button
                    type="button"
                    onClick={() => {
                      setRows((before) => before.filter((r) => r.key !== row.key));
                      setFocus(`${id}-add-header`);
                    }}
                    className={`${secondaryButtonClass} self-start`}
                  >
                    {t("settings.fetching.dialog.removeHeader", { n: (i + 1).toLocaleString(formatLocale()) })}
                  </button>
                </fieldset>
              ))}
              <button
                id={`${id}-add-header`}
                type="button"
                disabled={rows.length >= maxHeaders}
                onClick={() => {
                  const row = { ...authRow(""), name: "" };
                  setRows((before) => [...before, row]);
                  setFocus(nameId(row));
                }}
                className={`${secondaryButtonClass} self-start`}
              >
                {t("settings.fetching.dialog.addHeader")}
              </button>
            </>
          )}
          <p role="note" className={cautionClass}>
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 flex-none text-warning" />
            {t("settings.fetching.dialog.keyCaution")}
          </p>
        </div>

        {first && (
          <div role="group" aria-labelledby={`${id}-example`} className="flex flex-col gap-1">
            <p id={`${id}-example`} className={labelClass}>
              {t("settings.fetching.dialog.example")}
            </p>
            <code className="text-sm break-all text-text-body">
              {/* i18n-ignore: the command */}
              curl
              {sent.map((r) => (
                <span key={r.key}>
                  {` -H "${r.name.trim()}: ${r.prefix.trim() ? `${r.prefix.trim()} ` : ""}`}
                  <Masked lastFour={r.value !== "" ? (r.value.length >= 8 ? r.value.slice(-4) : "") : (r.lastFour ?? "")} glyph="••••" />
                  {`"`}
                </span>
              ))}
              {` https://${first.replace(/^\*\./, "a.")}${lines(prefixes)[0] ?? "/"}…`}
            </code>
          </div>
        )}

        {save.isError && !valueError && !fieldError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onDone} className={secondaryButtonClass}>
            {t("common.cancel")}
          </button>
          <button type="submit" disabled={save.isPending} className={saveButtonClass}>
            {app ? t("settings.fetching.allowApp.allow") : t("common.save")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** A refusal shown under the field it is about, and described on it. */
function FieldError({ id, error }: { id: string; error: unknown }) {
  return (
    <p id={id} role="alert" className="text-sm text-text">
      {errorText(error)}
    </p>
  );
}
