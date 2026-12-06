// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, call } from "../api/client";
import { errorText } from "../api/error-text";
import { useFindSkills, useSkills, type SkillView } from "../api/skills";
import { FormError, inputClass, labelClass } from "../components/form";
import { StatusPill } from "../components/list/ListRow";
import { filterChipClass } from "../components/list/ListView";
import { formatLocale } from "../i18n/i18n";
import { isOver as connectionIsOver } from "../routes/Connections";
import { isOver } from "../routes/dates";
import { firstSentence } from "./Installed";
import NoSkillsAccess from "./NoSkillsAccess";

/** Requests to start from: one for each kind of system skill people ask for most. */
const examples = ["questions", "pdf", "plot", "screenshot"] as const;

// The server's stop words (`Bm25.StopWords`), so "matched" names only the words that can tell skills apart.
const stopWords = new Set(
  (
    "a an and are as at be but by can do does for from has have how i if in into is it its my of on or our so that the their then there these this to was we were " +
    "what when where which who why will with you your aber als am auch auf aus bei bin bis da das dass dem den der des die doch du ein eine einem einen einer es " +
    "für hat ich ihr im ist ja kann mit nach nicht noch nur oder sich sie sind um und uns von vor war wie wir wo zu zum zur"
  ).split(" "),
);

const words = (text: string) => (text.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => w.toLowerCase());

/**
 * The request's words that the skill's name or description holds, as the server's word ranking reads them: letters and
 * digits, case-folded, without stop words or single letters. A skill found by its SKILL.md or by meaning has none.
 */
export function matchedTerms(request: string, skill: SkillView): string[] {
  const own = new Set(words(`${skill.name.replace(/-/g, " ")} ${skill.description}`));
  const terms = [...new Set(words(request))].filter((t) => (t.length > 1 || /\p{N}/u.test(t)) && !stopWords.has(t));
  return terms.filter((t) => own.has(t));
}

/** "Test as": a key of an agent or a connection that still opens something, as the server would answer it. */
function useCredentials() {
  const { t } = useTranslation();
  const keys = useQuery({ queryKey: ["keys"], queryFn: () => call(api.GET("/api/keys")) });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")) });
  return [
    ...(keys.data ?? []).filter((k) => k.kind === "agent" && !isOver(k)).map((k) => ({ id: k.id, name: k.name, label: t("skills.try.asKey", { name: k.name }) })),
    ...(connections.data ?? []).filter((c) => !connectionIsOver(c)).map((c) => ({ id: c.id, name: c.name, label: t("skills.try.asApp", { name: c.name }) })),
  ];
}

/**
 * Which skill an agent would pick for a request (UX package spec §11.11): what `skills find` returns, the top three live
 * while typing, optionally as one of her agent keys or connections would see it.
 */
export default function Try() {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  const [as, setAs] = useState("");
  // The text and the credential are asked together, once typing pauses.
  const [asked, setAsked] = useState({ q: "", as: "" });
  useEffect(() => {
    const timer = setTimeout(() => setAsked({ q: text.trim(), as }), 300);
    return () => clearTimeout(timer);
  }, [text, as]);
  const credentials = useCredentials();
  const skills = useSkills();
  const hits = useFindSkills(asked.q, asked.as || undefined);
  const chosen = credentials.find((c) => c.id === as);
  const blind = chosen && skills.data?.withoutSkills.includes(chosen.name) ? [chosen.name] : [];
  const top = (hits.data ?? []).slice(0, 3);
  const best = Math.max(...top.map((h) => Number(h.score)), 0);

  return (
    <>
      <p className="text-text-body">{t("skills.try.lead")}</p>
      <form onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-q`} className={labelClass}>
            {t("skills.try.request")}
          </label>
          <input id={`${id}-q`} value={text} onChange={(e) => setText(e.target.value)} className={inputClass} />
          <div role="group" aria-label={t("skills.try.examples")} className="flex flex-wrap gap-2">
            {examples.map((example) => (
              <button key={example} type="button" onClick={() => setText(t(`skills.try.example.${example}`))} className={filterChipClass}>
                {t(`skills.try.example.${example}`)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-as`} className={labelClass}>
            {t("skills.try.testAs")}
          </label>
          <select id={`${id}-as`} value={as} onChange={(e) => setAs(e.target.value)} className={inputClass}>
            <option value="">{t("skills.try.anyAgent")}</option>
            {credentials.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
      </form>
      <NoSkillsAccess names={blind} />
      {hits.isError && <FormError>{errorText(hits.error)}</FormError>}
      {asked.q !== "" && hits.data?.length === 0 && <p className="text-text-body">{t("skills.try.noneFits")}</p>}
      {top.length > 0 && (
        <ol aria-label={t("skills.try.fitting")} className="m-0 flex list-none flex-col gap-2 p-0">
          {top.map((h, i) => {
            const matched = matchedTerms(asked.q, h.skill);
            const share = best > 0 ? Math.round((Number(h.score) / best) * 100) : 0;
            return (
              <li
                key={`${h.skill.location}/${h.skill.path ?? h.skill.name}`}
                className={`flex min-w-0 flex-col gap-1.5 rounded-[12px] border p-3 ${i === 0 ? "border-text-body bg-raised" : "border-line"}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[0.9375rem] text-text">{h.skill.name}</span>
                  {i === 0 && <StatusPill label={t("skills.try.wouldPick")} tone="ok" />}
                </div>
                <p className="text-[0.8125rem] break-words text-text-body">{firstSentence(h.skill.description)}</p>
                <div
                  role="meter"
                  aria-label={t("skills.try.score")}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={share}
                  title={t("skills.try.scoreTitle", { score: Number(h.score).toLocaleString(formatLocale(), { minimumFractionDigits: 4, maximumFractionDigits: 4 }) })}
                  className="h-1.5 overflow-hidden rounded-full bg-surface-2"
                >
                  <div className={`h-full rounded-full ${i === 0 ? "bg-accent" : "bg-muted"}`} style={{ width: `${share}%` }} />
                </div>
                <p className="text-[0.8125rem] text-muted">{matched.length > 0 ? t("skills.try.matched", { terms: matched.join(", ") }) : t("skills.try.matchedOtherwise")}</p>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
