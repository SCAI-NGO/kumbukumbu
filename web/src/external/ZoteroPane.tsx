// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { noteUrl } from "../api/paths";
import { FormError, inputClass, labelClass, primaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { useOffline } from "../offline/mode";
import Outcomes, { sentence } from "../wikipedia/Outcomes";
import { useAddZoteroItems, useZoteroAccount, useZoteroCollections, useZoteroSearch, type ZoteroCollection, type ZoteroHit, type ZoteroOutcome } from "../zotero/api";
import { detect } from "./detect";
import type { PaneProps } from "./panes";

/** Typing pauses this long before Zotero is asked. */
const DEBOUNCE_MS = 300;

/** As many inputs as the server takes in one add. */
const MAX_INPUTS = 50;

/** An item as an input of the add: its library and key, as `external search` names it. */
const inputOf = (hit: ZoteroHit) => `${hit.library}/${hit.key}`;

/** Zotero's item type as the note's `item-type` says it, the server's `ZoteroNote.TypeName`: "journalArticle" is "Journal article". */
export const typeName = (type: string) => {
  const words = type.replace(/(?<=[a-z])([A-Z])/g, " $1").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The library's collections, each below the one it lies in, by name; a collection whose parent isn't listed stands at the top. */
function nested(collections: readonly ZoteroCollection[]): { collection: ZoteroCollection; depth: number }[] {
  const keys = new Set(collections.map((c) => c.key));
  const byName = (a: ZoteroCollection, b: ZoteroCollection) => a.name.localeCompare(b.name);
  const out: { collection: ZoteroCollection; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const collection of collections.filter((c) => (parent === null ? c.parent === null || !keys.has(c.parent) : c.parent === parent)).sort(byName)) {
      // Zotero's answer is untrusted: a cycle shows each collection once.
      if (seen.has(collection.key)) continue;
      seen.add(collection.key);
      out.push({ collection, depth });
      walk(collection.key, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const pathShown = (path: string) => path.replace(/\.md$/, "");

/**
 * Add from… Zotero (Zotero items design §7.1): her library, a collection of it and "only annotated" narrow what one
 * field searches; a DOI, a link or a key in the field is taken as it is. Rows to tick, one per item, with its creators,
 * type and year and badges for its PDF and annotations; one whose work is already in the vault of `folder` is linked,
 * with nothing to tick, unless it is there from another person's library, where her annotations join it. Without her
 * connection, a line leads to Settings › Zotero.
 */
export default function ZoteroPane({ folder, text, onText, onClose, autoFocus }: PaneProps) {
  const { t } = useTranslation();
  const id = useId();
  const offline = useOffline();
  const account = useZoteroAccount();
  const connected = account.data?.connected === true;
  const libraries = account.data?.libraries ?? [];
  const [chosenLibrary, setLibrary] = useState<string | undefined>();
  const library = chosenLibrary ?? libraries[0]?.ref;
  const [collection, setCollection] = useState<string | undefined>();
  const [annotated, setAnnotated] = useState(false);
  const [query, setQuery] = useState("");
  // What she ticked: input → its title and private parts, in the order ticked.
  const [ticked, setTicked] = useState<Map<string, { title: string; privateCount: number }>>(new Map());
  // A DOI, link or key in the field counts as ticked until she unticks it.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [outcomes, setOutcomes] = useState<{ outcome: ZoteroOutcome; title: string }[]>([]);
  const add = useAddZoteroItems();
  const field = useRef<HTMLInputElement>(null);
  const outcomeList = useRef<HTMLUListElement>(null);
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  useLayoutEffect(() => {
    const target = focusNext.current?.();
    if (focusNext.current && target) {
      focusNext.current = null;
      target.focus();
    }
  });

  const typed = text.trim();
  const direct = typed && detect(typed, ["zotero"]) === "zotero" ? typed : null;
  useEffect(() => {
    const next = direct ? "" : typed;
    const timer = setTimeout(() => setQuery(next), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, direct]);

  const collections = useZoteroCollections(library, connected && !offline);
  const search = useZoteroSearch({ q: query, library, collection, annotated }, folder, connected && !direct && !offline);
  const hits = search.data ?? [];
  const shownInputs = new Set(hits.map(inputOf));
  const selected = [...ticked].filter(([input]) => direct || !shownInputs.has(input));
  const inputs = [...new Set([...ticked.keys(), ...(direct && !skipped.has(direct) ? [direct] : [])])];
  const tooMany = inputs.length > MAX_INPUTS;
  const privateCount = [...ticked.values()].reduce((sum, item) => sum + item.privateCount, 0);

  const tick = (input: string, item: { title: string; privateCount: number }, on: boolean) =>
    setTicked((map) => {
      const next = new Map(map);
      if (on) next.set(input, item);
      else next.delete(input);
      return next;
    });
  const tickDirect = (on: boolean) =>
    setSkipped((set) => {
      const next = new Set(set);
      if (on) next.delete(direct!);
      else next.add(direct!);
      return next;
    });

  const submit = () =>
    add.mutate(
      { inputs, folder },
      {
        onSuccess: (done) => {
          setOutcomes(done.map((outcome) => ({ outcome, title: ticked.get(outcome.input)?.title ?? outcome.input })));
          setTicked(new Map());
          if (direct) onText("");
          focusNext.current = () => outcomeList.current ?? field.current;
        },
      },
    );

  const noteLink = (path: string) => <Link to={noteUrl(path)} onClick={onClose} className="text-kind-source underline underline-offset-2" />;
  const checkboxClass = "mt-1 size-4 flex-none accent-accent";
  const selectClass = "min-h-11 min-w-0 rounded-[8px] border border-line bg-bg px-2 text-[0.9375rem] text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

  if (account.data && !connected)
    return (
      <p className="text-text-body">
        <Trans
          i18nKey="external.zotero.connect"
          components={{ settings: <Link to="/settings/data-sources/zotero" onClick={onClose} className="text-accent-text underline underline-offset-2" /> }}
        />
      </p>
    );

  const error = account.error ?? collections.error ?? search.error ?? add.error;
  const number = (n: number | string) => Number(n);

  return (
    <>
      <input
        ref={field}
        type="search"
        value={text}
        onChange={(e) => onText(e.target.value)}
        aria-label={t("external.zotero.search")}
        placeholder={t("external.zotero.search")}
        autoComplete="off"
        spellCheck={false}
        disabled={offline}
        data-autofocus
        autoFocus={autoFocus}
        className={inputClass}
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex min-w-0 items-center gap-2 text-muted">
          {t("external.zotero.library")}
          <select
            value={library ?? ""}
            disabled={offline || direct !== null}
            onChange={(e) => {
              setLibrary(e.target.value);
              setCollection(undefined);
            }}
            className={selectClass}
          >
            {libraries.map((l) => (
              <option key={l.ref} value={l.ref}>
                {l.ref.startsWith("users/") ? t("external.zotero.myLibrary") : l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 items-center gap-2 text-muted">
          {t("external.zotero.collection")}
          <select value={collection ?? ""} disabled={offline || direct !== null} onChange={(e) => setCollection(e.target.value || undefined)} className={selectClass}>
            <option value="">{t("external.zotero.allItems")}</option>
            {nested(collections.data ?? []).map(({ collection: c, depth }) => (
              <option key={c.key} value={c.key}>
                {"   ".repeat(depth) + c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-text-body">
          <input type="checkbox" checked={annotated} disabled={offline || direct !== null} onChange={(e) => setAnnotated(e.target.checked)} className="size-4 accent-accent" />
          {t("external.zotero.annotated")}
        </label>
      </div>
      {offline && (
        <p role="status" className="text-text-body">
          {t("offline.needsConnection")}
        </p>
      )}
      {error !== null && <FormError>{sentence(error)}</FormError>}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        {selected.length > 0 && (
          <section aria-labelledby={`${id}-selected`} className="flex flex-col gap-1">
            <h3 id={`${id}-selected`} className={labelClass}>
              {t("external.zotero.selected")}
            </h3>
            <ul className="flex flex-col gap-1">
              {selected.map(([input, item]) => (
                <li key={input} className="flex min-h-11 items-start gap-3">
                  <input id={`${id}-selected-${input}`} type="checkbox" checked onChange={() => tick(input, item, false)} className={checkboxClass} />
                  <label htmlFor={`${id}-selected-${input}`} className="min-w-0 break-words text-text">
                    {item.title}
                  </label>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ul className="flex flex-col gap-1">
          {direct && (
            <li className="flex min-h-11 items-start gap-3">
              <input id={`${id}-direct`} type="checkbox" checked={!skipped.has(direct)} onChange={(e) => tickDirect(e.target.checked)} className={checkboxClass} />
              <label htmlFor={`${id}-direct`} className="flex min-w-0 flex-col">
                <span className="break-all text-text">{direct}</span>
                <span aria-hidden className="text-sm text-muted">
                  {t("external.zotero.direct")}
                </span>
              </label>
            </li>
          )}
          {!direct &&
            hits.map((hit) => {
              const input = inputOf(hit);
              const annotations = number(hit.annotations);
              const there = hit.alreadyIn !== null;
              const details = (
                <>
                  <span className={there ? "font-medium text-kind-source" : "font-medium text-text"}>{hit.title}</span>
                  <span className="text-sm text-muted">{[hit.creators, typeName(hit.itemType), hit.year].filter(Boolean).join(" · ")}</span>
                  <span className="flex flex-wrap gap-1.5 text-[0.75rem]">
                    <span className="rounded-full bg-surface-2 px-2 text-text-body">{hit.hasPdf ? t("external.zotero.pdf") : t("external.zotero.noPdf")}</span>
                    {annotations > 0 && (
                      <span className="rounded-full bg-surface-2 px-2 text-text-body">
                        {t("external.zotero.annotations", { count: annotations, n: annotations.toLocaleString(formatLocale()) })}
                      </span>
                    )}
                  </span>
                </>
              );
              // Already in this vault: its note linked (§7.1); tickable only where her annotations would join it.
              const already =
                hit.alreadyIn === null ? null : (
                  <span className="text-sm text-muted">
                    <Trans
                      i18nKey={hit.joins ? (hit.home ? "external.zotero.joins" : "external.zotero.joinsUnnamed") : "external.zotero.already"}
                      values={{ path: pathShown(hit.alreadyIn), name: hit.home }}
                      components={{ note: noteLink(hit.alreadyIn) }}
                    />
                  </span>
                );
              if (there && !hit.joins)
                return (
                  <li key={input} className="flex min-h-11 flex-col py-1 pl-7">
                    {details}
                    {already}
                  </li>
                );
              return (
                <li key={input} className="flex min-h-11 items-start gap-3">
                  <input
                    id={`${id}-${input}`}
                    type="checkbox"
                    checked={ticked.has(input)}
                    onChange={(e) => tick(input, { title: hit.title, privateCount: number(hit.privateCount) }, e.target.checked)}
                    className={checkboxClass}
                  />
                  <div className="flex min-w-0 flex-col">
                    <label htmlFor={`${id}-${input}`} className="flex min-w-0 flex-col">
                      {details}
                    </label>
                    {already}
                  </div>
                </li>
              );
            })}
          {!direct && search.data?.length === 0 && <li className="text-text-body">{t("external.zotero.none")}</li>}
        </ul>
      </div>
      {/* Always there, so a screen reader hears the outcomes as they come. */}
      <div role="status">
        {outcomes.length > 0 && (
          <Outcomes
            ref={outcomeList}
            label={t("external.zotero.outcomes")}
            items={outcomes.map(({ outcome, title }) => ({
              key: outcome.input,
              title,
              text:
                outcome.refusal === null && outcome.path ? (
                  <Trans i18nKey="external.zotero.added" values={{ path: pathShown(outcome.path) }} components={{ note: noteLink(outcome.path) }} />
                ) : (
                  outcome.refusal
                ),
            }))}
          />
        )}
      </div>
      {privateCount > 0 && <p className="text-sm text-muted">{t("external.zotero.private", { count: privateCount, n: privateCount.toLocaleString(formatLocale()) })}</p>}
      {tooMany && <p className="text-sm text-muted">{t("external.zotero.tooMany", { max: MAX_INPUTS })}</p>}
      <button type="button" disabled={offline || inputs.length === 0 || tooMany || add.isPending} onClick={submit} className={primaryButtonClass}>
        {inputs.length > 0 ? t("external.zotero.addN", { count: inputs.length, n: inputs.length.toLocaleString(formatLocale()) }) : t("external.zotero.add")}
      </button>
    </>
  );
}
