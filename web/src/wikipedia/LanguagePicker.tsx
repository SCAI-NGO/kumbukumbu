// SPDX-License-Identifier: AGPL-3.0-or-later
import { ArrowDown, ArrowUp } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../api/error-text";
import { FormError, inputClass, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { formatLocale } from "../i18n/i18n";
import { useSetWikipediaLanguages } from "./api";

/** As many as the server takes. */
const MAX_LANGUAGES = 20;

/** A Wikipedia language's name in the app's language; its code where the browser has no name for it. */
export function languageNamer(): (code: string) => string {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([formatLocale()], { type: "language" });
  } catch {
    // No names in this browser: the codes.
  }
  return (code) => {
    try {
      return names?.of(code) ?? code;
    } catch {
      return code;
    }
  };
}

const moveButtonClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-text disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Her Wikipedia languages (mount vaults design §4.2): those she has on top, in her order, moved by buttons; every other
 * below, found by name or code, ticked to add. Saved for her account, not this device. The focus stays with what she
 * moved, or goes to the row beside what she ticked away, and a moved language's new place is said aloud.
 */
export default function LanguagePicker({ languages, known, onClose }: { languages: string[]; known: string[]; onClose(): void }) {
  const { t } = useTranslation();
  const id = useId();
  const dialog = useDialog<HTMLDivElement>(onClose);
  const save = useSetWikipediaLanguages();
  const [chosen, setChosen] = useState(languages);
  const [query, setQuery] = useState("");
  const name = useMemo(languageNamer, []);
  const others = useMemo(() => {
    const q = query.trim().toLowerCase();
    return known
      .filter((code) => !chosen.includes(code))
      .map((code) => ({ code, name: name(code) }))
      .filter((l) => !q || l.name.toLowerCase().includes(q) || l.code.startsWith(q))
      .sort((a, b) => a.name.localeCompare(b.name, formatLocale()));
  }, [known, chosen, query, name]);

  // The control to focus once the list has changed, by its id.
  const focusNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });
  const [said, setSaid] = useState("");
  const control = (part: "chosen" | "up" | "down" | "other", code: string) => `${id}-${part}-${code}`;
  const say = (code: string, at: number, total: number) => setSaid(t("wikipedia.languages.position", { name: name(code), at: at + 1, total }));

  const move = (at: number, by: -1 | 1) => {
    const code = chosen[at];
    const to = at + by;
    const next = [...chosen];
    [next[at], next[to]] = [next[to], next[at]];
    setChosen(next);
    // At the edge its arrow is off: the other one takes the focus.
    const edge = to === 0 || to === next.length - 1;
    focusNext.current = control(edge ? (by < 0 ? "down" : "up") : by < 0 ? "up" : "down", code);
    say(code, to, next.length);
  };
  const remove = (code: string) => {
    const at = chosen.indexOf(code);
    const next = chosen.filter((c) => c !== code);
    setChosen(next);
    const beside = next[at] ?? next[at - 1];
    focusNext.current = beside ? control("chosen", beside) : `${id}-chosen`;
  };
  const choose = (code: string) => {
    const at = others.findIndex((l) => l.code === code);
    const beside = others[at + 1] ?? others[at - 1];
    setChosen([...chosen, code]);
    focusNext.current = beside ? control("other", beside.code) : `${id}-others`;
    say(code, chosen.length, chosen.length + 1);
  };
  const fits = chosen.length >= 1 && chosen.length <= MAX_LANGUAGES;

  return (
    <div className="absolute inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-4 rounded-t-[16px] border border-line bg-surface p-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[16px]"
      >
        <h2 id={`${id}-title`} className="text-[1.375rem] font-bold text-text">
          {t("wikipedia.languages.title")}
        </h2>
        <p className="text-sm text-muted">{t("wikipedia.languages.lead")}</p>
        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          <section aria-labelledby={`${id}-chosen`} className="flex flex-col gap-1">
            <h3 id={`${id}-chosen`} tabIndex={-1} className={`${labelClass} focus:outline-none`}>
              {t("wikipedia.languages.chosen")}
            </h3>
            <ol className="flex flex-col">
              {chosen.map((code, at) => (
                <li key={code} className="flex min-h-11 items-center gap-2">
                  <label className="flex min-w-0 flex-1 items-center gap-3 text-text">
                    <input id={control("chosen", code)} type="checkbox" checked onChange={() => remove(code)} className="size-4 flex-none accent-accent" />
                    <span className="truncate">{name(code)}</span>
                  </label>
                  <button id={control("up", code)} type="button" aria-label={t("wikipedia.languages.up", { name: name(code) })} disabled={at === 0} onClick={() => move(at, -1)} className={moveButtonClass}>
                    <ArrowUp size={18} aria-hidden />
                  </button>
                  <button id={control("down", code)} type="button" aria-label={t("wikipedia.languages.down", { name: name(code) })} disabled={at === chosen.length - 1} onClick={() => move(at, 1)} className={moveButtonClass}>
                    <ArrowDown size={18} aria-hidden />
                  </button>
                </li>
              ))}
            </ol>
          </section>
          <section aria-labelledby={`${id}-others`} className="flex flex-col gap-1.5">
            <h3 id={`${id}-others`} tabIndex={-1} className={`${labelClass} focus:outline-none`}>
              {t("wikipedia.languages.others")}
            </h3>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label={t("wikipedia.languages.find")}
              placeholder={t("wikipedia.languages.find")}
              autoComplete="off"
              data-autofocus
              className={inputClass}
            />
            <ul className="flex flex-col">
              {others.map((l) => (
                <li key={l.code}>
                  <label className="flex min-h-11 items-center gap-3 text-text">
                    <input id={control("other", l.code)} type="checkbox" checked={false} onChange={() => choose(l.code)} className="size-4 flex-none accent-accent" />
                    <span className="truncate">{l.name}</span>
                  </label>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <p aria-live="polite" className="sr-only">
          {said}
        </p>
        {!fits && <p className="text-sm text-muted">{t("wikipedia.languages.limit", { max: MAX_LANGUAGES })}</p>}
        {save.isError && <FormError>{errorText(save.error)}</FormError>}
        <div className="flex gap-2">
          <button type="button" onClick={onClose} className={`${secondaryButtonClass} flex-1`}>
            {t("common.cancel")}
          </button>
          <button type="button" disabled={!fits || save.isPending} onClick={() => save.mutate(chosen, { onSuccess: onClose })} className={`${primaryButtonClass} flex-1`}>
            {t("common.save")}
          </button>
        </div>
      </div>
    </div>
  );
}
