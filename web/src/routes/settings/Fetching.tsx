// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { HttpError } from "../../api/client";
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
  type FetchSiteView,
} from "../../api/fetchSites";
import { fetchLogUrl, myFetchesUrl } from "../../api/paths";
import { sessionQuery } from "../../api/publications";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../../components/form";
import { Section } from "./Section";

/** The most headers a site sends (§3.1). */
const maxHeaders = 8;

const textareaClass = `${inputClass.replace("h-12", "min-h-24")} py-2 font-mono`;

/** "Matches a.data.gv.at and b.c.data.gv.at, not data.gv.at" for a wildcard host (UX #6); nothing for another. */
function matches(host: string): string | null {
  const base = host.trim().toLowerCase();
  if (!base.startsWith("*.") || base.length < 3) return null;
  const name = base.slice(2);
  return `Matches a.${name} and b.c.${name}, not ${name}`;
}

/** A value shown by its last four characters (none for a short one), read as "key ending in 3 f 2 a" (§6.4). */
function Masked({ lastFour, glyph }: { lastFour: string; glyph: string }) {
  return (
    <>
      <span aria-hidden="true">
        {glyph}
        {lastFour}
      </span>
      <span className="sr-only">{lastFour ? `key ending in ${[...lastFour].join(" ")}` : "key, hidden"}</span>
    </>
  );
}

/** The usage line (UX #4): her fetches in the last 7 days, and the last one's app and vault. */
function usage(site: FetchSiteView): string {
  if (Number(site.uses) === 0) return "No fetches in the last 90 days";
  const recent = Number(site.recentUses);
  const count = recent === 0 ? "No fetches in the last 7 days" : `${recent} ${recent === 1 ? "fetch" : "fetches"} in the last 7 days`;
  if (!site.lastApp) return count;
  return `${count}, last by ${site.lastApp}${site.lastVault ? ` in /${site.lastVault}` : ""}`;
}

type Opened = { site?: FetchSiteView; hosts: string; prefixes: string };

/**
 * The form a link (§6.2) opens: its host, and its prefix where it parses; none for a host that doesn't, nor for a
 * wildcard: the server's refusals never link one, and a link that does may be an agent's way to every host under a
 * suffix anyone can register (audit 0.8.0, L8-16). She can still type one herself.
 */
function linked(add: string | null, path: string | null): Opened | null {
  const host = parseHost(add ?? "");
  return host && !host.startsWith("*.") ? { hosts: host, prefixes: parsePrefix(path ?? "") ?? "" } : null;
}

/**
 * Settings → "Fetching from the web" (named sources and curl design §6.1): the sites her agents may fetch from, each with
 * or without a key, and where the server offers it, any public site. Only where the server fetches at all. A link
 * (`?add=<host>&path=<prefix>`, §6.2, the way in from curl's refusal) opens the form filled in; nothing is saved until Save.
 */
export default function Fetching() {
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
  const confirm = params.get("confirm");
  const [opened, setOpened] = useState<Opened | null>(() => linked(add, path));
  // A link followed while the page is open (a refusal's link in a note, say) opens the form too.
  useEffect(() => {
    const target = linked(add, path);
    if (target) setOpened(target);
  }, [add, path]);
  // Where focus goes back to once what held it is gone: the control that opened the form, or "Add a site".
  const [focus, setFocus] = useState<string | null>(null);
  const addId = `${headingId}-add`;
  const editId = (site: FetchSiteView) => `${headingId}-edit-${site.id}`;
  const anyHost = useMutation({
    mutationFn: setFetchAnyHost,
    onSuccess: (view) => queryClient.setQueryData(fetchSitesKey, view),
  });

  const view = sites.data;
  useEffect(() => {
    if (focus === null) return;
    const target = document.getElementById(focus);
    if (!target) return;
    target.focus();
    setFocus(null);
  }, [focus, opened, view]);

  if (curl === false) return <p className="text-text-body">This server doesn't fetch from the web.</p>;
  const close = () => {
    setFocus(opened?.site && view?.sites.some((s) => s.id === opened.site!.id) ? editId(opened.site) : addId);
    setOpened(null);
    if (params.has("add") || params.has("path")) {
      // A confirmation the form was opened from stays, to be confirmed with the site now allowed.
      const kept = new URLSearchParams(params);
      kept.delete("add");
      kept.delete("path");
      setParams(kept, { replace: true });
    }
  };

  return (
    <Section title="Fetching from the web">
      <p className="rounded-[8px] bg-accent/10 px-2.5 py-1.5 text-xs text-text-body">
        <span className="font-semibold">Preview.</span>{" "}
        <a href="https://github.com/SCAI-NGO/kumbukumbu/issues" target="_blank" rel="noreferrer" className="text-accent-text underline underline-offset-[3px]">
          Tell us what you use it for
        </a>
        .
      </p>
      <p className="text-text-body">Your agents can fetch data into your vaults with curl, from the sites you list here and no others.</p>
      <p className="text-text-body">Allowing a site trusts it with whatever an agent of yours puts into a URL, your notes included.</p>
      <p className="text-text-body">
        Every fetch of your apps, into a vault or not:{" "}
        <Link to={myFetchesUrl} className="text-accent underline">
          Fetches of my apps
        </Link>
      </p>
      {confirm && <SourceConfirm path={confirm} onDone={() => setParams({}, { replace: true })} />}
      {sites.isError && <FormError>{errorText(sites.error)}</FormError>}
      {view?.unopenable && <p className="text-text">Your saved sites can't be opened on this server any more; add them again.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="font-semibold text-text">
          Sites your agents may fetch from
        </h3>
        {view && !opened && (
          <button id={addId} type="button" onClick={() => setOpened({ hosts: "", prefixes: "" })} className={secondaryButtonClass}>
            Add a site
          </button>
        )}
      </div>
      {opened && <SiteForm key={opened.site?.id ?? `new:${opened.hosts}:${opened.prefixes}`} opened={opened} onDone={close} />}
      {view && view.sites.length > 0 && (
        <ul aria-labelledby={headingId} className="flex flex-col divide-y divide-line rounded-[12px] border border-line">
          {view.sites.map((site) => (
            <SiteRow
              key={site.id}
              site={site}
              editId={editId(site)}
              onEdit={() =>
                setOpened({
                  site,
                  hosts: site.hosts.join("\n"),
                  prefixes: site.prefixes.join("\n"),
                })
              }
              onRemoved={() => setFocus(opened ? null : addId)}
            />
          ))}
        </ul>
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
            Let my agents fetch from any public site (without a key)
          </label>
          <p id={`${headingId}-any-hint`} className="text-sm text-muted">
            This trusts every public site with whatever an agent of yours puts into a URL.
          </p>
          {anyHost.isError && <FormError>{errorText(anyHost.error)}</FormError>}
        </div>
      )}
    </Section>
  );
}

/**
 * The confirmation a refusal links to (`?confirm=<path>`, audit 0.8.0, D5): a named source another user last changed runs
 * with her sites and keys only once she has seen what it fetches where and confirmed it, once per version. The host is
 * shown large, as the one value that decides where her key goes; the link may be an agent's.
 */
function SourceConfirm({ path, onDone }: { path: string; onDone(): void }) {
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
        Confirm a named source
      </h3>
      {source.isPending && <p className="text-sm text-muted">Loading …</p>}
      {source.isError && <FormError>{errorText(source.error)}</FormError>}
      {view && (
        <>
          <p className="text-text-body">
            {view.byOther ? (
              <>
                <span className="font-semibold">{view.changedBy}</span> last changed <span className="font-mono break-all">{view.path}</span>. Your agents run
                it with your own sites and keys only once you confirm this version; a later change asks again.
              </>
            ) : (
              <>
                You wrote <span className="font-mono break-all">{view.path}</span> last: it needs no confirmation.
              </>
            )}
          </p>
          <dl className="flex flex-col gap-2">
            <div>
              <dt className={labelClass}>Fetches from</dt>
              <dd className="font-mono text-lg break-all text-text">{host ?? "no valid URL"}</dd>
              {view.url && <dd className="font-mono text-sm break-all text-text-body">{view.url}</dd>}
            </div>
            <div>
              <dt className={labelClass}>With</dt>
              <dd className="text-text-body">
                {!site ? (
                  <>
                    None of your sites: it can't run until you allow its host.
                    {host && (
                      <>
                        {" "}
                        <Link to={`?${new URLSearchParams({ confirm: path, add: host })}`} className="text-accent underline">
                          Allow {host}
                        </Link>
                      </>
                    )}
                  </>
                ) : site.anyHost ? (
                  "Any public site, without a key."
                ) : (
                  <>
                    {site.label ? `${site.label} (${site.hosts.join(", ")})` : site.hosts.join(", ")}
                    {site.headers.length === 0
                      ? ", no key"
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
              <dt className={labelClass}>Writes into</dt>
              <dd className="font-mono break-all text-text-body">
                {view.target ?? <span className="font-sans">the agent's output, or the file the agent names</span>}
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
                Confirmed. Your agents can run this version of it.
              </p>
              <button type="button" onClick={onDone} className={`${secondaryButtonClass} self-start`}>
                Done
              </button>
            </>
          ) : (
            view.byOther && (
              <div className="flex gap-2">
                <button type="button" onClick={onDone} className={secondaryButtonClass}>
                  Cancel
                </button>
                <button type="button" disabled={confirm.isPending} onClick={() => confirm.mutate(view.version)} className={primaryButtonClass}>
                  Confirm
                </button>
              </div>
            )
          )}
        </>
      )}
    </section>
  );
}

function SiteRow({ site, editId, onEdit, onRemoved }: { site: FetchSiteView; editId: string; onEdit(): void; onRemoved(): void }) {
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const removeRef = useRef<HTMLButtonElement>(null);
  // The question takes focus when it opens, and gives it back to Remove when cancelled; a removed site's goes to "Add a site".
  const asked = useRef(false);
  useEffect(() => {
    if (removing) cancelRef.current?.focus();
    else if (asked.current) removeRef.current?.focus();
    asked.current = removing;
  }, [removing]);
  const remove = useMutation({
    mutationFn: () => removeFetchSite(site.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: fetchSitesKey });
      onRemoved();
    },
  });
  const name = site.hosts[0];
  return (
    <li className="flex flex-col gap-1.5 px-3 py-3">
      <div className="flex flex-col gap-0.5">
        {site.hosts.map((host) => (
          <div key={host}>
            <p className="font-mono break-all text-text">
              {host}
              {site.prefixes.length > 0 && <span className="text-text-body"> {site.prefixes.join(" ")}</span>}
            </p>
            {matches(host) && <p className="text-sm text-muted">{matches(host)}</p>}
          </div>
        ))}
      </div>
      {site.label && <p className="text-text-body">{site.label}</p>}
      {site.headers.length === 0 ? (
        <p className="text-sm text-text-body">No key</p>
      ) : (
        site.headers.map((h) => (
          <p key={h.id} className="font-mono text-sm break-all text-text-body">
            Key: {h.name} {h.prefix && `${h.prefix} `}
            <Masked lastFour={h.lastFour} glyph="…" />
          </p>
        ))
      )}
      <p className="text-sm text-muted">
        {usage(site)}
        {/* Her own entries there, which she may see in any vault she has (§6.1); the server names none she no longer has. */}
        {site.lastVault && (
          <>
            {" · "}
            <Link to={fetchLogUrl(site.lastVault)} aria-label={`Fetch log of /${site.lastVault}`} className="text-accent underline">
              Fetch log
            </Link>
          </>
        )}
      </p>
      {removing ? (
        <div role="group" aria-label={`Remove ${name}?`} className="flex flex-col gap-2 rounded-[12px] border border-line bg-surface-2 p-3">
          <p className="text-text-body">Agents can no longer fetch from {site.hosts.join(", ")}; named sources that use it point to this page again.</p>
          {remove.isError && <FormError>{errorText(remove.error)}</FormError>}
          <div className="flex gap-2">
            <button ref={cancelRef} type="button" onClick={() => setRemoving(false)} className={secondaryButtonClass}>
              Cancel
            </button>
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className={secondaryButtonClass}>
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          <button id={editId} type="button" aria-label={`Edit ${name}`} onClick={onEdit} className={secondaryButtonClass}>
            Edit
          </button>
          <button ref={removeRef} type="button" aria-label={`Remove ${name}`} onClick={() => setRemoving(true)} className={secondaryButtonClass}>
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

/** A header in the form: `id` and `lastFour` for a saved one, whose value stays unless `replacing` brings a new one. */
type Row = {
  key: number;
  id?: string;
  name: string;
  prefix: string;
  value: string;
  lastFour?: string;
  replacing: boolean;
};

let nextKey = 0;
const bearer = (): Row => ({
  key: nextKey++,
  name: "Authorization",
  prefix: "Bearer",
  value: "",
  replacing: false,
});
const isBearer = (row: Row) => row.name.trim().toLowerCase() === "authorization" && row.prefix.trim() === "Bearer";
const saved = (row: Row) => row.id !== undefined && !row.replacing;
const lines = (text: string) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** The server's refusal of kept values that would go to a new host or port: the names of every header it asks for. */
const valuesAgain = (error: unknown) => {
  const names = error instanceof HttpError && error.status === 400 ? /^Enter the values? of (.+?) again/.exec(error.message)?.[1] : undefined;
  return names?.split(/, | and /) ?? [];
};

/**
 * The field a refusal of the site is about, told by the server's sentence (`FetchSites.Normalise`, `CheckOverlap`): its
 * prefixes, or its hosts (a host that isn't one, too many or none, one already in another site); none for the rest.
 */
function fieldOf(error: unknown): "hosts" | "prefixes" | null {
  if (!(error instanceof HttpError) || error.status !== 400) return null;
  if (/path prefix/.test(error.message)) return "prefixes";
  if (/a host this can fetch from|at least one host|at most \d+ hosts|is already in another of your sites/.test(error.message)) return "hosts";
  return null;
}

/**
 * Add or Edit (§6.1): hosts, prefixes, label, and "Key or token (optional)" sent as `Authorization: Bearer …`; "Change
 * how it's sent" opens the header list. A saved value shows masked with Replace, never itself; an edit sends its id back.
 */
function SiteForm({ opened, onDone }: { opened: Opened; onDone(): void }) {
  const id = useId();
  const queryClient = useQueryClient();
  const site = opened.site;
  const [hosts, setHosts] = useState(opened.hosts);
  const [prefixes, setPrefixes] = useState(opened.prefixes);
  const [label, setLabel] = useState(site?.label ?? "");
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
  const [expanded, setExpanded] = useState(() => !(rows.length === 0 || (rows.length === 1 && isBearer(rows[0]))));
  const [valueError, setValueError] = useState<{
    keys: number[];
    text: string;
  } | null>(null);
  const [focus, setFocus] = useState<string | null>(`${id}-hosts`);
  useEffect(() => {
    if (focus === null) return;
    document.getElementById(focus)?.focus();
    setFocus(null);
  }, [focus]);

  const valueId = (row: Row) => `${id}-value-${row.key}`;
  const nameId = (row: Row) => `${id}-name-${row.key}`;
  const change = (key: number, patch: Partial<Row>) => setRows((before) => before.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const replace = (row: Row) => {
    change(row.key, { replacing: true });
    setFocus(valueId(row));
  };

  const save = useMutation({
    mutationFn: (body: FetchSiteRequest) => (site ? editFetchSite(site.id, body) : addFetchSite(body)),
    onSuccess: async () => {
      // A confirmation open beside the form shows the site it now runs with.
      await Promise.all([queryClient.invalidateQueries({ queryKey: fetchSitesKey }), queryClient.invalidateQueries({ queryKey: ["fetch-source"] })]);
      onDone();
    },
    onError: (error) => {
      const field = fieldOf(error);
      if (field) return setFocus(`${id}-${field}`);
      const names = valuesAgain(error).map((n) => n.toLowerCase());
      const asked = rows.filter((r) => names.includes(r.name.trim().toLowerCase()));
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
    save.mutate({
      hosts: lines(hosts),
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

  const fieldError = save.isError ? fieldOf(save.error) : null;
  const wildcards = lines(hosts).flatMap((h) => matches(h) ?? []);
  const first = lines(hosts)[0];
  const title = site ? `Edit ${site.hosts[0]}` : "Add a site";
  const token = rows[0];

  /** The field for a header's new value; described by the server's error when it asked for this one again. */
  const valueField = (row: Row | undefined, labelText: string) => {
    const fieldId = row ? valueId(row) : `${id}-token`;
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
          onChange={(e) => (row ? change(row.key, { value: e.target.value }) : setRows([{ ...bearer(), value: e.target.value }]))}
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

  return (
    <form onSubmit={submit} aria-labelledby={`${id}-title`} className="flex flex-col gap-3 rounded-[12px] border border-line bg-surface-2 p-3">
      <h4 id={`${id}-title`} className="font-semibold text-text">
        {title}
      </h4>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-hosts`} className={labelClass}>
          Hosts
        </label>
        <textarea
          id={`${id}-hosts`}
          value={hosts}
          onChange={(e) => setHosts(e.target.value)}
          aria-invalid={fieldError === "hosts" ? true : undefined}
          aria-describedby={`${id}-hosts-hint${wildcards.length > 0 ? ` ${id}-wildcards` : ""}${fieldError === "hosts" ? ` ${id}-hosts-error` : ""}`}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={textareaClass}
        />
        {fieldError === "hosts" && <FieldError id={`${id}-hosts-error`} error={save.error} />}
        <p id={`${id}-hosts-hint`} className="text-sm text-muted">
          One per line: grafana.example.com, or *.example.com for its subdomains; :port if it isn't 443.
        </p>
        {wildcards.length > 0 && (
          <ul id={`${id}-wildcards`} className="text-sm text-muted">
            {wildcards.map((hint) => (
              <li key={hint}>{hint}.</li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-prefixes`} className={labelClass}>
          Path prefixes (optional)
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
          One per line, such as /api/v1/; none for the whole host. A prefix narrows what agents fetch, but the host is the boundary: allow only hosts you trust
          as a whole.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-label`} className={labelClass}>
          Label (optional)
        </label>
        <input id={`${id}-label`} value={label} onChange={(e) => setLabel(e.target.value)} autoComplete="off" className={inputClass} />
      </div>

      {!expanded ? (
        <>
          {token && saved(token) ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-text">
                Key or token: <Masked lastFour={token.lastFour ?? ""} glyph="…" />
              </p>
              <button type="button" onClick={() => replace(token)} className={secondaryButtonClass}>
                Replace the key
              </button>
            </div>
          ) : (
            valueField(token, "Key or token (optional)")
          )}
          <p className="text-sm text-muted">
            Sent as Authorization: Bearer …. Never shown again and kept encrypted, but under the server's own key: in this preview, whoever runs this server can
            read it. Save a key the site lets you limit and revoke. Kumbu² 1.0.0 changes this.
          </p>
          <button
            type="button"
            onClick={() => {
              const opening = rows.length > 0 ? rows : [bearer()];
              setRows(opening);
              setExpanded(true);
              setFocus(nameId(opening[0]));
            }}
            className={`${secondaryButtonClass} self-start`}
          >
            Change how it's sent
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-3">
          {rows.map((row, i) => (
            <fieldset key={row.key} className="flex flex-col gap-2 rounded-[10px] border border-line p-3">
              <legend className="px-1 text-sm text-text">Header {i + 1}</legend>
              <div className="flex flex-col gap-1.5">
                <label htmlFor={nameId(row)} className={labelClass}>
                  Name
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
                  Prefix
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
              {saved(row) ? (
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-text">
                    Value: <Masked lastFour={row.lastFour ?? ""} glyph="…" />
                  </p>
                  <button type="button" onClick={() => replace(row)} className={secondaryButtonClass}>
                    Replace the value of {row.name.trim() || `header ${i + 1}`}
                  </button>
                </div>
              ) : (
                valueField(row, "Value")
              )}
              <button
                type="button"
                onClick={() => {
                  setRows((before) => before.filter((r) => r.key !== row.key));
                  setFocus(`${id}-add-header`);
                }}
                className={`${secondaryButtonClass} self-start`}
              >
                Remove header {i + 1}
              </button>
            </fieldset>
          ))}
          <button
            id={`${id}-add-header`}
            type="button"
            disabled={rows.length >= maxHeaders}
            onClick={() => {
              const row = { ...bearer(), name: "", prefix: "" };
              setRows((before) => [...before, row]);
              setFocus(nameId(row));
            }}
            className={`${secondaryButtonClass} self-start`}
          >
            Add a header
          </button>
        </div>
      )}

      {first && (
        <div role="group" aria-labelledby={`${id}-example`} className="flex flex-col gap-1">
          <p id={`${id}-example`} className={labelClass}>
            Resolved example
          </p>
          <code className="text-sm break-all text-text-body">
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
      <div className="flex gap-2">
        <button type="button" onClick={onDone} className={secondaryButtonClass}>
          Cancel
        </button>
        <button type="submit" disabled={save.isPending} className={primaryButtonClass}>
          Save
        </button>
      </div>
    </form>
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
