// SPDX-License-Identifier: AGPL-3.0-or-later
import { useContext, useMemo, useState } from "react";
import { ChevronDown, Languages } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { HttpError } from "../api/client";
import { errorText } from "../api/error-text";
import { atLeast, useLevel } from "../api/notes";
import { vaultOf } from "../api/paths";
import { Menu } from "../components/Menu";
import SourceMark from "../external/SourceMark";
import { formatLocale } from "../i18n/i18n";
import { barButtonClass } from "../note/ChangedElsewhere";
import { NEEDS_CONNECTION, useOffline } from "../offline/mode";
import { PaneSide, useOpenNote } from "../shell/openInPane";
import { useSetMain, useUpdateArticle, useWikipediaAccount, useWriteAbout, type ArticleState } from "./api";
import { languageNamer } from "./LanguagePicker";

/** Wikipedia away or failing (502) says so in the server's own sentence; everything else as the app says it. */
const sentence = (error: unknown) => (error instanceof HttpError && error.status === 502 && error.message ? error.message : errorText(error));

const asOf = (at: string) => new Intl.DateTimeFormat(formatLocale(), { day: "numeric", month: "short", year: "numeric" }).format(new Date(at));

const linkClass = "underline underline-offset-[3px] focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Above an article, in place of the edit tools (mount vaults design §7.3): its source, the language shown with the
 * switch to her other languages it has (`language`, for this view only), the date of its revision and the licence;
 * which languages are newer on Wikipedia or new there, with Update for whoever may write while the server offers
 * Wikipedia; Write about this and Open on Wikipedia, always. Viewing a language other than the main one says that only
 * her view changes, with the button to make it the main one for a maintainer (external notes design §4, §5.2). `state`
 * is asked as the article opens and after a later write; offline the bar shows what it knows, and what needs Wikipedia or a write says it
 * needs a connection. `hint`: she typed into the article, which isn't edited here.
 */
export default function ArticleBar({
  path,
  state,
  chosen,
  shown: showing,
  onLanguage,
  textError,
  hint,
}: {
  path: string;
  state: ArticleState | undefined;
  /** The language she reads in: her first stored one (`state.view`) until she chooses another; null until `state` is in. */
  chosen: string | null;
  /** The language whose text is on screen when it isn't the main one: null for the main one, as until the chosen one's text is in. */
  shown: string | null;
  onLanguage(language: string): void;
  /** Why the chosen language's text didn't come. */
  textError: string | null;
  hint: boolean;
}) {
  const { t, i18n } = useTranslation();
  const offline = useOffline();
  // Named in the app's language, and again when that changes.
  const name = useMemo(languageNamer, [i18n.resolvedLanguage]); // eslint-disable-line react-hooks/exhaustive-deps
  const update = useUpdateArticle(path);
  const setMain = useSetMain(path);
  // Update writes and fetches: with write, and while the server offers Wikipedia (`KUMBU_WIKIPEDIA`).
  // Both asked on every render: a hook behind `&&` is skipped while the vault list is still coming (a hard reload),
  // and the render after it, which calls it, fails.
  const level = useLevel(vaultOf(path));
  const offered = useWikipediaAccount().data?.offered === true;
  const mayUpdate = atLeast(level, "write") && offered;
  const writeAbout = useWriteAbout();
  const openNote = useOpenNote();
  const side = useContext(PaneSide) ?? "left";
  const [said, setSaid] = useState<string | null>(null);

  const shown = showing ?? state?.main;
  const stored = shown ? state?.stored[shown] : undefined;
  const url = stored?.url ?? state?.url;
  const fresh = [
    ...(state?.newer.length ? [t("wikipedia.article.newer", { names: state.newer.map(name).join(", ") })] : []),
    ...(state?.gained.length ? [t("wikipedia.article.gained", { names: state.gained.map(name).join(", ") })] : []),
  ];

  const runUpdate = () => {
    setSaid(null);
    update.mutate(undefined, {
      onSuccess: (outcomes) => setSaid(outcomes[0]?.refusal ?? t("wikipedia.article.updated")),
      onError: (error) => setSaid(sentence(error)),
    });
  };
  const makeMain = (language: string) => {
    setSaid(null);
    setMain.mutate(language, { onError: (error) => setSaid(errorText(error)) });
  };
  const write = () => {
    setSaid(null);
    writeAbout.mutate(path, {
      onSuccess: (created) => openNote(created, { side, mode: "write" }),
      onError: (error) => setSaid(errorText(error)),
    });
  };
  const writeButton = (
    <button type="button" onClick={write} disabled={offline || writeAbout.isPending} title={offline ? NEEDS_CONNECTION : undefined} className={`${barButtonClass} disabled:opacity-40`}>
      {t("wikipedia.article.writeAbout")}
    </button>
  );

  return (
    <section aria-label={t("wikipedia.article.label")} className="flex flex-none flex-col border-b border-line bg-surface pr-1.5 pl-4 text-[0.8125rem] text-muted print:hidden">
      <div className="flex min-h-11 flex-wrap items-center gap-x-1.5">
        <SourceMark type="wikipedia" hidden />
        <span className="font-medium text-kind-source">{t("wikipedia.article.source")}</span>
        {state && shown && (
          <>
            <span aria-hidden>·</span>
            {state.languages.length > 1 && !offline ? (
              <Menu
                label={t("wikipedia.article.language", { name: name(chosen ?? state.main) })}
                placement="below"
                items={state.languages.map((code) => ({
                  label: name(code),
                  icon: Languages,
                  checked: code === (chosen ?? state.main),
                  after: code === state.main && (
                    <span className="rounded-full border border-line px-2 py-0.5 text-[0.75rem] text-kind-source">
                      <span className="sr-only">, </span>
                      {t("wikipedia.article.main")}
                    </span>
                  ),
                  onSelect: () => onLanguage(code),
                }))}
                className="inline-flex h-11 items-center gap-1 rounded-[8px] px-1.5 text-text-body hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
              >
                {name(chosen ?? state.main)}
                <ChevronDown size={16} aria-hidden className="text-muted" />
              </Menu>
            ) : (
              <span className="text-text-body" title={state.languages.length > 1 ? NEEDS_CONNECTION : undefined}>
                {name(shown)}
              </span>
            )}
            {stored && (
              <>
                <span aria-hidden>·</span>
                <span>{t("wikipedia.article.asOf", { date: asOf(stored.at) })}</span>
              </>
            )}
          </>
        )}
        <span aria-hidden>·</span>
        <span>{t("wikipedia.article.licence")}</span>
      </div>
      {state && shown && shown !== state.main && (
        <div className="flex min-h-11 flex-wrap items-center gap-x-1">
          <p className="text-text-body">{t("wikipedia.article.onlyView", { name: name(state.main) })}</p>
          {state.mayMain ? (
            <button type="button" onClick={() => makeMain(shown)} disabled={offline || setMain.isPending} title={offline ? NEEDS_CONNECTION : undefined} className={`${barButtonClass} disabled:opacity-40`}>
              {t("wikipedia.article.makeMain", { name: name(shown) })}
            </button>
          ) : (
            <p>{t("wikipedia.article.maintainersOnly")}</p>
          )}
        </div>
      )}
      {fresh.length > 0 && (
        <div className="flex min-h-11 flex-wrap items-center gap-x-1">
          <p className="text-text-body">{fresh.join(" · ")}</p>
          {mayUpdate && (
            <button type="button" onClick={runUpdate} disabled={offline || update.isPending} title={offline ? NEEDS_CONNECTION : undefined} className={`${barButtonClass} disabled:opacity-40`}>
              {t("wikipedia.article.update")}
            </button>
          )}
        </div>
      )}
      {textError && (
        <p role="alert" className="py-1 text-text-body">
          {textError}
        </p>
      )}
      {said && (
        <p role="status" className="py-1 text-text-body">
          {said}
        </p>
      )}
      {hint && (
        <p role="status" className="flex flex-wrap items-center gap-x-1 text-text-body">
          {t("wikipedia.article.notEdited")}
          {writeButton}
        </p>
      )}
      <div className="flex min-h-11 flex-wrap items-center gap-x-1">
        {!hint && writeButton}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className={`${barButtonClass} inline-flex items-center`}>
            {t("wikipedia.article.open")}
            <span aria-hidden> ↗</span>
          </a>
        )}
      </div>
      {offline && <p className="pb-2 text-text-body">{t("offline.needsConnection")}</p>}
    </section>
  );
}

/**
 * Zen mode leaves the bar out (zen mode spec, decision 8); the attribution the licence asks for stays, one quiet line
 * at the article's end, linking the shown language's article.
 */
export function ArticleAttribution({ state, language }: { state: ArticleState | undefined; language: string | null }) {
  const stored = state?.stored[language ?? state.main];
  if (!stored) return null;
  return (
    <p className="mt-10 text-[0.8125rem] text-muted">
      <Trans
        i18nKey="wikipedia.article.attribution"
        values={{ title: stored.title }}
        components={{ site: <a href={stored.url} target="_blank" rel="noopener noreferrer" className={linkClass} /> }}
      />
    </p>
  );
}
