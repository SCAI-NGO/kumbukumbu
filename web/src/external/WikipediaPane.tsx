// SPDX-License-Identifier: AGPL-3.0-or-later
import { ChevronDown } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Trans, useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useVaults } from "../api/notes";
import { noteUrl, vaultOf } from "../api/paths";
import { FormError, inputClass, labelClass, primaryButtonClass } from "../components/form";
import { formatLocale, i18n } from "../i18n/i18n";
import { useOffline } from "../offline/mode";
import { meaningsOf, useAddArticles, useSetWikipediaLanguages, useWikipediaAccount, useWikipediaSearch, type AddOutcome, type SearchRow } from "../wikipedia/api";
import LanguagePicker, { languageNamer } from "../wikipedia/LanguagePicker";
import Outcomes, { sentence } from "../wikipedia/Outcomes";
import type { PaneProps } from "./panes";

/** Typing pauses this long before Wikipedia is asked. */
const DEBOUNCE_MS = 300;

/** As many inputs as the server takes in one add. */
const MAX_INPUTS = 50;

/**
 * Until she chooses (mount vaults design §4.2): the app's language, then English, each once and only where Wikipedia
 * has it. The app's "pt-BR" and "zh-TW" are Wikipedia's "pt" and "zh".
 */
export function proposedLanguages(appLanguage: string, known: readonly string[]): string[] {
  const own = appLanguage.split("-")[0].toLowerCase();
  return [...new Set([own, "en"])].filter((code) => known.includes(code));
}

/** What the field takes as it is, without a search (§7.2): a link (Wikipedia's, mobile or Wikidata's) or a Wikidata id. */
const isDirect = (text: string) => /^https?:\/\/\S+$/i.test(text) || /^[\w.-]+\.(wikipedia|wikidata)\.org\/\S*$/i.test(text) || /^Q\d+$/i.test(text);

/** The item a row stands for, as an input of the add: its Wikidata id, else a link to its one page. */
const inputOf = (row: SearchRow) => row.item ?? `https://${row.languages[0].language}.wikipedia.org/wiki/${encodeURIComponent(row.languages[0].title.replaceAll(" ", "_"))}`;

const keyOf = (row: SearchRow) => row.item ?? `${row.languages[0].language}:${row.languages[0].title}`;

/** A note's path as Add from… names it, its vault first: `/Thinkers/Friedrich Schiller`. */
const pathShown = (path: string) => path.replace(/\.md$/, "");

/**
 * Add from… Wikipedia (mount vaults design §7.2, external notes design §5.1): one field searches Wikipedia in her
 * languages, or takes a link or an id as it is; rows to tick, one per item, those already in the vault of `folder`
 * linked instead, with nothing to tick; a disambiguation page opens its meanings in place. What she ticked stays ticked
 * across searches, shown as Selected while the rows don't show it. One button adds them to `folder` (`/Work/People`),
 * and the outcome of each shows.
 */
export default function WikipediaPane({ folder, text, onText, onClose, autoFocus, layer }: PaneProps) {
  const { t } = useTranslation();
  const id = useId();
  const offline = useOffline();
  const account = useWikipediaAccount();
  const saveLanguages = useSetWikipediaLanguages();
  const [query, setQuery] = useState("");
  const [picking, setPicking] = useState(false);
  // What she ticked: input → its title, in the order ticked.
  const [ticked, setTicked] = useState<Map<string, string>>(new Map());
  // A link or id in the field counts as ticked until she unticks it.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [meanings, setMeanings] = useState<Map<string, SearchRow[]>>(new Map());
  const [opening, setOpening] = useState<string | null>(null);
  const [meaningsError, setMeaningsError] = useState<unknown>(null);
  const [outcomes, setOutcomes] = useState<{ outcome: AddOutcome; title: string }[]>([]);
  const add = useAddArticles();
  const name = useMemo(languageNamer, []);
  const field = useRef<HTMLInputElement>(null);
  const outcomeList = useRef<HTMLUListElement>(null);
  // The element to focus once the next render is in: a row of meanings, the outcomes, or the field.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);
  useLayoutEffect(() => {
    const target = focusNext.current?.();
    if (focusNext.current && target) {
      focusNext.current = null;
      target.focus();
    }
  });

  const typed = text.trim();
  const direct = isDirect(typed) ? typed : null;
  useEffect(() => {
    const next = direct ? "" : typed;
    const timer = setTimeout(() => setQuery(next), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed, direct]);

  const saved = account.data?.languages ?? null;
  const languages = saved ?? (account.data ? proposedLanguages(i18n.resolvedLanguage ?? "en", account.data.all) : null);
  // The proposal becomes hers on her first search, once: the server searches in what it has saved. Read again first, so
  // a choice made on another device meanwhile stands.
  const proposing = useRef(false);
  const { mutate: save } = saveLanguages;
  const { refetch } = account;
  useEffect(() => {
    if (!query || !account.data || saved !== null || proposing.current) return;
    proposing.current = true;
    void refetch().then(({ data }) => {
      if (!data || data.languages !== null) return;
      const proposal = proposedLanguages(i18n.resolvedLanguage ?? "en", data.all);
      if (proposal.length) save(proposal);
    });
  }, [query, account.data, saved, refetch, save]);

  const search = useWikipediaSearch(query, saved, folder, !offline);
  const rows = (search.data ?? []).flatMap((row) => meanings.get(keyOf(row)) ?? [row]);
  const shownInputs = new Set(rows.map(inputOf));
  const selected = [...ticked].filter(([input]) => direct || !shownInputs.has(input));
  const inputs = [...new Set([...ticked.keys(), ...(direct && !skipped.has(direct) ? [direct] : [])])];
  const tooMany = inputs.length > MAX_INPUTS;

  const tick = (input: string, title: string, on: boolean) =>
    setTicked((map) => {
      const next = new Map(map);
      if (on) next.set(input, title);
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

  const rowId = (key: string) => `${id}-${key}`;
  // One request a page, however often it is tapped; the first meaning takes the focus, or the field where there is none.
  const openMeanings = (row: SearchRow) => {
    const key = keyOf(row);
    if (opening !== null) return;
    setOpening(key);
    setMeaningsError(null);
    meaningsOf(row.languages[0].language, row.languages[0].title, folder).then(
      (found) => {
        focusNext.current = () => (found.length ? document.getElementById(rowId(keyOf(found[0]))) : field.current);
        setMeanings((map) => new Map(map).set(key, found));
        setOpening(null);
      },
      (error: unknown) => {
        setMeaningsError(error);
        setOpening(null);
      },
    );
  };

  // What is being added, named as she ticked it, for the line that says so while it runs.
  const [adding, setAdding] = useState<string[]>([]);
  const embedded = !!useVaults({ passive: true }).data?.find((v) => v.name === vaultOf(folder))?.embeddings;
  const submit = () => {
    setOutcomes([]);
    setAdding(inputs.map((input) => ticked.get(input) ?? input));
    add.mutate(
      { inputs, folder },
      {
        onSuccess: (done) => {
          setOutcomes(done.map((outcome) => ({ outcome, title: ticked.get(outcome.input) ?? outcome.input })));
          setTicked(new Map());
          if (direct) onText("");
          focusNext.current = () => outcomeList.current ?? field.current;
        },
      },
    );
  };

  const error = account.error ?? search.error ?? add.error ?? saveLanguages.error ?? meaningsError;
  const noteLink = (path: string) => <Link to={noteUrl(path)} onClick={onClose} className="text-kind-source underline underline-offset-2" />;
  const checkboxClass = "mt-1 size-4 flex-none accent-accent";

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          ref={field}
          type="search"
          value={text}
          onChange={(e) => onText(e.target.value)}
          aria-label={t("wikipedia.add.search")}
          placeholder={t("wikipedia.add.search")}
          autoComplete="off"
          spellCheck={false}
          disabled={offline}
          data-autofocus
          autoFocus={autoFocus}
          className={`${inputClass} min-w-0 flex-1`}
        />
        {languages && (
          <button
            type="button"
            aria-label={t("wikipedia.add.languages", { names: languages.map(name).join(", ") })}
            onClick={() => setPicking(true)}
            disabled={offline}
            className="flex min-h-11 flex-none items-center gap-1 rounded-[8px] px-2 text-left text-[0.9375rem] text-accent-text hover:bg-surface-2 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="truncate">{languages.map(name).join(", ")}</span>
            <ChevronDown size={16} aria-hidden className="flex-none" />
          </button>
        )}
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
              {t("wikipedia.add.selected")}
            </h3>
            <ul className="flex flex-col gap-1">
              {selected.map(([input, title]) => (
                <li key={input} className="flex min-h-11 items-start gap-3">
                  <input id={`${id}-selected-${input}`} type="checkbox" checked onChange={() => tick(input, title, false)} className={checkboxClass} />
                  <label htmlFor={`${id}-selected-${input}`} className="min-w-0 break-words text-text">
                    {title}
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
                  {t("wikipedia.add.direct")}
                </span>
              </label>
            </li>
          )}
          {!direct &&
            rows.map((row) => {
              const key = keyOf(row);
              const first = row.languages[0];
              const codes = row.languages.map((l) => l.language.toUpperCase()).join(" · ");
              const description = row.languages.find((l) => l.description)?.description;
              const details = (
                <>
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className={row.already ? "font-medium text-kind-source" : "font-medium text-text"}>{first.title}</span>
                    <span className="font-mono text-[0.75rem] text-dim">{codes}</span>
                  </span>
                  {row.disambiguation ? (
                    <span className="text-sm text-muted">{t("wikipedia.add.meanings")}</span>
                  ) : (
                    description && <span className="text-sm text-muted">{description}</span>
                  )}
                </>
              );
              if (row.disambiguation)
                return (
                  <li key={key}>
                    <button
                      type="button"
                      aria-busy={opening === key}
                      onClick={() => openMeanings(row)}
                      className="flex min-h-11 w-full flex-col rounded-[8px] py-1 pl-7 text-left hover:bg-surface-2 aria-busy:opacity-60 focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      {details}
                    </button>
                  </li>
                );
              // Already in this vault: its note linked, nothing to tick (§5.1). In another vault it is no obstacle,
              // as the server answers for the vault of `folder`.
              if (row.already)
                return (
                  <li key={key} className="flex min-h-11 flex-col py-1 pl-7">
                    {details}
                    <span className="text-sm text-muted">
                      <Trans i18nKey="wikipedia.add.already" values={{ path: pathShown(row.already) }} components={{ note: noteLink(row.already) }} />
                    </span>
                  </li>
                );
              const input = inputOf(row);
              return (
                <li key={key} className="flex min-h-11 items-start gap-3">
                  <input id={rowId(key)} type="checkbox" checked={ticked.has(input)} onChange={(e) => tick(input, first.title, e.target.checked)} className={checkboxClass} />
                  <label htmlFor={rowId(key)} className="flex min-w-0 flex-col">
                    {details}
                  </label>
                </li>
              );
            })}
          {!direct && search.data?.length === 0 && <li className="text-text-body">{t("wikipedia.add.none")}</li>}
        </ul>
      </div>
      {/* Always there, so a screen reader hears the outcomes as they come. */}
      <div role="status">
        {add.isPending && <Adding titles={adding} />}
        {outcomes.length > 0 && (
          <Outcomes
            ref={outcomeList}
            label={t("wikipedia.add.outcomes")}
            items={outcomes.map(({ outcome, title }) => ({
              key: outcome.input,
              title,
              text:
                outcome.refusal === null && outcome.path ? (
                  <Trans i18nKey="wikipedia.add.added" values={{ path: pathShown(outcome.path) }} components={{ note: noteLink(outcome.path) }} />
                ) : (
                  outcome.refusal
                ),
            }))}
          />
        )}
        {embedded && outcomes.some(({ outcome }) => outcome.refusal === null && outcome.path) && <p className="mt-2 text-sm text-muted">{t("wikipedia.add.indexing")}</p>}
      </div>
      {tooMany && <p className="text-sm text-muted">{t("wikipedia.add.tooMany", { max: MAX_INPUTS })}</p>}
      <button type="button" disabled={offline || inputs.length === 0 || tooMany || add.isPending} onClick={submit} className={primaryButtonClass}>
        {inputs.length > 0 ? t("wikipedia.add.add", { count: inputs.length, n: inputs.length.toLocaleString(formatLocale()) }) : t("wikipedia.add.title")}
      </button>
      {/* Over the dialog, beside it in its backdrop, as the dialog itself sits. */}
      {picking && languages && account.data && layer && createPortal(<LanguagePicker languages={languages} known={account.data.all} onClose={() => setPicking(false)} />, layer)}
    </>
  );
}

/**
 * While an add runs: what it is doing and for how long already. An article comes in each of her languages, with its
 * pictures, one request after another to Wikipedia; that takes seconds, half a minute for a long one. The server says
 * nothing until it is done, so the bar runs without a measure.
 */
function Adding({ titles }: { titles: string[] }) {
  const { t } = useTranslation();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="flex flex-col gap-2">
      <p className="text-text-body">
        {titles.length === 1 ? t("wikipedia.add.addingOne", { title: titles[0] }) : t("wikipedia.add.addingMany", { n: titles.length.toLocaleString(formatLocale()) })}
        {/* Counted for the eye; a screen reader hears the sentence once, not every second. */}
        {seconds >= 3 && (
          <span aria-hidden className="text-muted">
            {" "}
            · {t("wikipedia.add.seconds", { n: seconds.toLocaleString(formatLocale()) })}
          </span>
        )}
      </p>
      <div role="progressbar" aria-label={t("wikipedia.add.progress")} className="h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div className="h-full w-1/3 rounded-full bg-accent motion-safe:animate-[k-indeterminate_1.4s_ease-in-out_infinite]" />
      </div>
    </div>
  );
}
