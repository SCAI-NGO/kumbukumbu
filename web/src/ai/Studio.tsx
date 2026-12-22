// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { errorText } from "../api/error-text";
import { isDrive, useVaults } from "../api/notes";
import { inVault, vaultOf } from "../api/paths";
import { FormError, labelClass, primaryButtonClass, secondaryButtonClass } from "../components/form";
import { Sheet } from "../components/Sheet";
import { useOpenNote } from "../shell/openInPane";
import { vaultPageUrl } from "../vaults/open";
import { actions, connectedOn, levelOf, levels, promptLevelOf, savedPrompt, unaccepted, useAi, useGlossarySources, usePrompts, type AiAction, type AiInfo, type AiLevel, type AiPrompt } from "./api";
import { PreviewBadge, useBlocked } from "./BeeMenu";
import { LevelsSection, resolvedText, useResolvedFor } from "./Levels";
import { LinkedNotes, useLinkedNotes } from "./LinkedNotes";
import { OnSelection } from "./OnSelection";
import { closeStudio, openAcceptance, openPrompts, useAiRun, useRun, useSelected } from "./run";
import { TargetField } from "./TranslateSheet";

type Tab = "actions" | "levels" | "glossary";
const tabs: Tab[] = ["actions", "levels", "glossary"];

const tabClass = (on: boolean) =>
  `flex min-h-9 flex-1 items-center justify-center rounded-[8px] px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-raised font-medium text-text" : "text-text-body hover:bg-surface-2"}`;
const choiceClass = (on: boolean) =>
  `flex min-h-11 w-full items-center gap-2 rounded-[10px] border px-3 py-1 text-left focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${on ? "border-accent bg-accent/15 text-text" : "border-line text-text hover:bg-surface-2"}`;

/** The AI actions studio of the note it was opened for, rendered once by the shell. */
export default function StudioHost() {
  const path = useAiRun((s) => s.studio);
  return path ? <Studio key={path} path={path} /> : null;
}

/**
 * The AI actions studio (AI actions spec §7): Actions (an action or a saved prompt, its level, Translate's target, Run),
 * Levels (the levels of Settings › External › LLM, and the way to this vault's own) and Glossary (what goes with a run
 * on this note).
 */
function Studio({ path }: { path: string }) {
  const { t } = useTranslation();
  const id = useId();
  const info = useAi().data;
  const [tab, setTab] = useState<Tab>("actions");
  if (!info) return null;
  return (
    <Sheet title={t("ai.studio.title")} onClose={closeStudio}>
      <div role="tablist" aria-label={t("ai.studio.title")} className="flex flex-none gap-1 rounded-[12px] border border-line p-1">
        {tabs.map((k) => (
          <button key={k} id={`${id}-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls={`${id}-panel`} onClick={() => setTab(k)} className={tabClass(tab === k)}>
            {t(`ai.studio.tabs.${k}`)}
          </button>
        ))}
      </div>
      <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className="flex flex-col gap-3">
        {tab === "actions" && <ActionsTab path={path} info={info} />}
        {tab === "levels" && <LevelsTab path={path} info={info} />}
        {tab === "glossary" && <GlossaryTab path={path} info={info} />}
      </div>
    </Sheet>
  );
}

type Choice = { kind: "action"; action: AiAction } | { kind: "prompt"; path: string };

function ActionsTab({ path, info }: { path: string; info: AiInfo }) {
  const { t } = useTranslation();
  const id = useId();
  const run = useRun();
  const blocked = useBlocked(path);
  const prompts = usePrompts(vaultOf(path)).data ?? [];
  const [choice, setChoice] = useState<Choice>({ kind: "action", action: "proofread" });
  const prompt = choice.kind === "prompt" ? prompts.find((p) => p.path === choice.path) : undefined;
  const remembered = choice.kind === "action" ? levelOf(info, choice.action) : prompt ? promptLevelOf(info, prompt) : "balanced";
  // A level picked here holds for this choice; another choice starts from its own.
  const [picked, setPicked] = useState<{ choice: Choice; level: AiLevel } | null>(null);
  const level = picked?.choice === choice ? picked.level : remembered;
  const [to, setTo] = useState(info.targets[0] ?? "");
  const translate = choice.kind === "action" && choice.action === "translate";
  const keyed = connectedOn(info);
  const here = useResolvedFor(path).resolved;
  const resolved = prompt?.resolved ?? here;
  // Neither on a selection, nor on a drive, nor with a prompt others can change (deepened AI actions spec §3).
  const vault = useVaults().data?.find((v) => v.name === vaultOf(path));
  const selected = useSelected(path);
  const linkable = blocked === null && !selected && !!vault && !isDrive(vault) && (choice.kind === "action" || prompt?.acceptance === null);
  const linked = useLinkedNotes(path, linkable);
  const ready = keyed && blocked === null && linked.links !== null && !!resolved?.[level].name && (translate ? to.trim() !== "" : choice.kind === "action" || (!!prompt && prompt.problem === null));

  const submit = () => {
    const links = linked.links ?? [];
    if (choice.kind === "action") void run(path, { action: choice.action, level, target: translate ? to.trim().slice(0, 100) : null, links });
    else if (prompt) void run(path, { action: "prompt", level, prompt: savedPrompt(prompt), links });
  };

  const shared = prompts.filter((p) => p.shared);
  const promptChoice = (p: AiPrompt) => {
    const on = choice.kind === "prompt" && choice.path === p.path;
    return (
      <button key={p.path} type="button" role="radio" aria-checked={on} title={p.problem ?? undefined} onClick={() => setChoice({ kind: "prompt", path: p.path })} className={choiceClass(on)}>
        <span className={`min-w-0 flex-1 truncate ${p.problem ? "opacity-50" : ""}`}>{p.name}</span>
        <span className="flex max-w-[50%] min-w-0 flex-col text-right text-[0.8125rem] text-muted">
          <span className="truncate">{vaultOf(p.path)}</span>
          {p.shared && p.changedBy !== null && <span className="truncate">{t("ai.accept.changedBy", { name: p.changedBy })}</span>}
        </span>
      </button>
    );
  };

  return (
    <>
      <OnSelection path={path} />
      <div role="radiogroup" aria-label={t("ai.studio.action")} className="flex flex-col gap-1">
        {actions.map((action) => {
          const on = choice.kind === "action" && choice.action === action;
          return (
            <button key={action} type="button" role="radio" aria-checked={on} onClick={() => setChoice({ kind: "action", action })} className={choiceClass(on)}>
              {t(`ai.actions.${action}`)}
            </button>
          );
        })}
        <p className="flex items-center gap-2 pt-2 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">
          {t("ai.menu.prompts")}
          <PreviewBadge />
        </p>
        {prompts.filter((p) => !p.shared).map(promptChoice)}
        {shared.length > 0 && <p className="pt-2 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">{t("ai.menu.shared")}</p>}
        {shared.map(promptChoice)}
      </div>
      <button type="button" onClick={() => openPrompts(path)} className={`${secondaryButtonClass} self-start`}>
        {t("ai.studio.newPrompt")}
      </button>

      <div role="radiogroup" aria-labelledby={`${id}-level`} className="flex flex-col gap-1.5">
        <span id={`${id}-level`} className={labelClass}>
          {t("ai.studio.level")}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {levels.map((l) => {
            const r = resolved?.[l];
            const on = l === level;
            return (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setPicked({ choice, level: l })}
                className={`${choiceClass(on)} w-auto min-w-0 flex-1 basis-32 flex-col items-start`}
              >
                <span className="font-medium">{t(`ai.levels.${l}`)}</span>
                {r && <span className={`text-[0.8125rem] ${r.name ? "text-text-body" : "text-danger"}`}>{resolvedText(t, r)}</span>}
              </button>
            );
          })}
        </div>
        <p className="text-sm text-muted">{t("ai.studio.remembered")}</p>
      </div>

      {translate && <TargetField to={to} onChange={setTo} targets={info.targets} />}
      {choice.kind === "prompt" && prompt && (
        <div className="flex flex-col gap-1.5">
          <span className={labelClass}>
            {t("ai.studio.prompt")} · {t(`ai.prompts.modes.${prompt.mode}`)}
          </span>
          {prompt.problem && <p className="text-sm text-danger">{prompt.problem}</p>}
          {unaccepted(prompt) ? (
            <>
              <p className="text-sm text-text-body">{t("ai.accept.why")}</p>
              <button type="button" onClick={() => openAcceptance(prompt.path, () => {})} className={`${secondaryButtonClass} self-start`}>
                {t("ai.accept.read")}
              </button>
            </>
          ) : (
            <>
              <pre className="max-h-48 overflow-y-auto rounded-[12px] border border-line bg-bg px-3 py-2 font-mono text-sm break-words whitespace-pre-wrap text-text">{prompt.text}</pre>
              <button type="button" onClick={() => openPrompts(path, prompt.path)} className={`${secondaryButtonClass} self-start`}>
                {t("ai.studio.edit")}
              </button>
            </>
          )}
        </div>
      )}
      {linkable && <LinkedNotes chosen={linked} />}
      {!keyed && <p className="text-sm text-text-body">{t("ai.menu.noKey")}</p>}
      <button type="button" disabled={!ready} title={blocked ?? undefined} onClick={submit} className={primaryButtonClass}>
        {t("ai.studio.run")}
      </button>
    </>
  );
}

/** The base configuration's levels, and the way to the overrides of this note's vault (more AI providers spec §5). */
function LevelsTab({ path, info }: { path: string; info: AiInfo }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const vault = vaultOf(path);
  return (
    <>
      <LevelsSection info={info} />
      <button
        type="button"
        onClick={() => {
          closeStudio();
          navigate(vaultPageUrl(vault, "ai"));
        }}
        className={`${secondaryButtonClass} self-start`}
      >
        {t("ai.studio.vaultLevels", { vault })}
      </button>
    </>
  );
}

/**
 * What goes with a run on this note (§5): the notes its vault's glossary and fixed translations come from (the root
 * files and the marked notes), each with what it gave or why it gave nothing and a way to open it, then the person's
 * own glossary.
 */
function GlossaryTab({ path, info }: { path: string; info: AiInfo }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const openNote = useOpenNote();
  const vault = vaultOf(path);
  const sources = useGlossarySources(vault);
  const open = (at: string) => {
    closeStudio();
    openNote(at);
  };

  return (
    <>
      <p className="text-sm text-text-body">{t("ai.studio.glossary.intro")}</p>
      <section aria-label={t("ai.studio.glossary.sources", { vault })} className="flex flex-col gap-1.5">
        <h3 className="font-medium text-text">{t("ai.studio.glossary.sources", { vault })}</h3>
        {sources.isError && <FormError>{errorText(sources.error)}</FormError>}
        {sources.data?.length === 0 && <p className="text-sm text-muted">{t("ai.studio.glossary.noSources")}</p>}
        {sources.data && sources.data.length > 0 && (
          <ul className="flex flex-col gap-1">
            {sources.data.map((source) => (
              <li key={source.path} className="flex flex-col gap-1 rounded-[10px] border border-line px-3 py-1">
                <span className="flex items-center gap-2">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-text">{inVault(source.path)}</span>
                    {source.problem ? (
                      <span className="text-[0.8125rem] text-danger">{source.problem}</span>
                    ) : (
                      <span className="text-[0.8125rem] text-muted">{t(`ai.studio.glossary.${source.kind}`, { count: source.count })}</span>
                    )}
                  </span>
                  <button type="button" aria-label={t("ai.studio.glossary.openNamed", { name: inVault(source.path) })} onClick={() => open(source.path)} className={secondaryButtonClass}>
                    {t("ai.studio.glossary.open")}
                  </button>
                </span>
                {source.rows.length > 0 && (
                  <TermTable
                    headers={[t("ai.settings.term"), ...(source.kind === "glossary" ? [t("ai.settings.note")] : source.targets)]}
                    rows={source.rows.map((row) => row.map((cell) => cell ?? ""))}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={t("ai.studio.glossary.personal")} className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h3 className="min-w-0 flex-1 font-medium text-text">{t("ai.studio.glossary.personal")}</h3>
          <button
            type="button"
            onClick={() => {
              closeStudio();
              navigate("/settings/services/ai-actions");
            }}
            className={secondaryButtonClass}
          >
            {t("ai.studio.glossary.edit")}
          </button>
        </div>
        {info.glossary.length === 0 ? (
          <p className="text-sm text-muted">{t("ai.studio.glossary.none")}</p>
        ) : (
          <TermTable headers={[t("ai.settings.term"), t("ai.settings.note")]} rows={info.glossary.map((row) => [row.term, row.note])} />
        )}
      </section>
    </>
  );
}

/** A glossary or fixed translations as a table: the term first, then its note or one entry per target. */
function TermTable({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {headers.map((header, i) => (
              <th key={i} scope="col" className={`${labelClass} pr-2 font-normal`}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-t border-line">
              {row.map((cell, c) => (
                <td key={c} className={`py-1 pr-2 ${c === 0 ? "text-text" : "text-text-body"}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
