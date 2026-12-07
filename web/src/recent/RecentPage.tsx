// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { FormError } from "../components/form";
import ListView, { filterChipClass } from "../components/list/ListView";
import { useDiscreet } from "../discreet/state";
import type { FlagName } from "../flags/api";
import { useNoteHref } from "../shell/openInPane";
import WindowFrame from "../windows/WindowFrame";
import { useRecent } from "./api";
import { changeItems, FlagFilterRow } from "./rows";

/** As many as the server answers at most; the list pages through them 50 at a time. */
const LIMIT = 500;
/** The words are sent once typing pauses, not for every key. */
const TYPING_MS = 250;

/**
 * `/recent`, a light window over the notes: the notes and attachments of every vault the session shows, by their last
 * change, newest first, under time headers (UX package spec §7). Narrowed by words over the path with its vault, to
 * one vault (All vaults at first) and by flag. The filters live here alone, never in the address or the device's
 * storage: a discreet vault's name must reach neither.
 */
export default function RecentPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const noteHref = useNoteHref();
  const [typed, setTyped] = useState("");
  const [words, setWords] = useState("");
  const [flag, setFlag] = useState<FlagName | null>(null);
  const [only, setOnly] = useState<string | null>(null);
  const [listed, setListed] = useState<string[]>([]);
  useEffect(() => {
    if (typed === words) return;
    const timer = setTimeout(() => setWords(typed), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed, words]);
  // Hiding the discreet vaults, or a vault marked discreet elsewhere (`gone`), starts the filters again: the words or the
  // vault chosen may name one hidden now, and the page stays mounted. What was answered before goes too: the rows kept
  // for the filters as they were would be shown again, for as long as the page asks. Showing them leaves the filters
  // be: after a reload the session and the vault list answer after the page is up, and what was typed names nothing hidden.
  useEffect(
    () =>
      useDiscreet.subscribe((s, previous) => {
        const hidden =
          (previous.revealed && !s.revealed) || [...previous.names].some((name) => !s.names.has(name)) || [...s.gone].some((name) => !previous.gone.has(name));
        if (!hidden) return;
        setTyped("");
        setWords("");
        setFlag(null);
        setOnly(null);
        void queryClient.resetQueries({ queryKey: ["recent"] });
      }),
    [queryClient],
  );
  // One vault chosen: every other one the last answer listed is switched off.
  const skip = only === null ? [] : listed.filter((v) => v !== only);
  const recent = useRecent({ words, flag, skip, limit: LIMIT });
  const view = recent.data;
  // A vault the answer no longer lists (marked discreet elsewhere, or gone) is no longer chosen.
  useEffect(() => {
    if (!view) return;
    setListed((was) => (was.join("\n") === view.vaults.join("\n") ? was : view.vaults));
    if (only !== null && !view.vaults.includes(only)) setOnly(null);
  }, [view, only]);

  const items = view ? changeItems(view.items, { href: noteHref, go: (to, state) => void navigate(to, { replace: true, state }), vaultChip: true, t }) : [];

  return (
    <WindowFrame kind="light" title={t("recent.title")}>
      <div className="px-3 py-3 lg:px-4">
        <div className="mx-auto flex max-w-2xl flex-col gap-3">
          {view && view.vaults.length > 0 && (
            <div role="group" aria-label={t("recent.vaults")} className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={only === null} onClick={() => setOnly(null)} className={filterChipClass}>
                {t("recent.allVaults")}
              </button>
              {view.vaults.map((vault) => (
                <button key={vault} type="button" aria-pressed={only === vault} onClick={() => setOnly(only === vault ? null : vault)} className={filterChipClass}>
                  {vault}
                </button>
              ))}
            </div>
          )}
          <FlagFilterRow flag={flag} onFlag={setFlag} />
          {recent.isError && <FormError>{errorText(recent.error)}</FormError>}
          {/* Always there, so the field keeps the focus and what is typed while the rows come. */}
          <ListView title={t("recent.changes")} things={t("recent.things")} items={items} empty={view ? t("recent.empty") : recent.isError ? "" : t("recent.loading")} search={{ value: typed, onChange: setTyped }} autoFocus />
        </div>
      </div>
    </WindowFrame>
  );
}
