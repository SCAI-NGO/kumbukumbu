// SPDX-License-Identifier: AGPL-3.0-or-later
import { BookOpenCheck, BotMessageSquare, FileText, Languages, MessageSquareText, SlidersHorizontal, SpellCheck, SquarePen, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { isNotForAi, useFileMarks, useVaults } from "../api/notes";
import { vaultOf } from "../api/paths";
import { Menu, type MenuItem } from "../components/Menu";
import type { HandoffState } from "../handoff/store";
import { actions, connectedOn, levelOf, promptLevelOf, usePrompts, type AiAction, type AiInfo, type AiLevel, type AiPrompt, type Resolved } from "./api";
import { Bee } from "./Bee";
import { useResolvedFor } from "./Levels";
import { openPicker, openPrompts, openStudio, useRun, useStartRun } from "./run";

const icons: Record<AiAction, LucideIcon> = { proofread: SpellCheck, "fair-copy": FileText, summary: BookOpenCheck, translate: Languages };

const buttonClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/** The level an action will run with, and the model it resolves to, as a small chip at its row's end. */
export function LevelChip({ level, resolved }: { level: AiLevel; resolved?: Resolved }) {
  const { t } = useTranslation();
  return (
    <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[0.6875rem] whitespace-nowrap text-text-body">
      {[t(`ai.levels.${level}`), resolved?.name].filter(Boolean).join(" · ")}
    </span>
  );
}

/** Custom prompts are complete in 1.1.0 but marked so (spec §6). */
export function PreviewBadge() {
  const { t } = useTranslation();
  return <span className="rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[0.6875rem] tracking-normal text-accent-text normal-case">{t("ai.menu.preview")}</span>;
}

/** Custom prompts are complete in 1.1.0 but marked so (spec §6). */
export function PreviewBadge() {
  const { t } = useTranslation();
  return <span className="rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[0.6875rem] tracking-normal text-accent-text normal-case">{t("ai.menu.preview")}</span>;
}

/** Why no AI action may run on the note (Not for AI: its vault's mark, or the note's), or null. */
export function useBlocked(path: string): string | null {
  const { t } = useTranslation();
  const vault = useVaults().data?.find((v) => v.name === vaultOf(path));
  const marks = useFileMarks(path).notForAi;
  return isNotForAi(vault) ? t("ai.menu.notForAiVault") : marks.mine || marks.owner ? t("ai.menu.notForAiNote") : null;
}

/** The saved prompts run last that are still listed, at most `count`, most recent first (spec §2). */
export function useRecentPrompts(path: string, info: AiInfo, count = 3): AiPrompt[] {
  const recent = info.recentPrompts ?? [];
  const listed = usePrompts(vaultOf(path), recent.length > 0).data ?? [];
  return recent.flatMap((p) => listed.filter((prompt) => prompt.path === p)).slice(0, count);
}

const heading = (text: string, badge = false) => (
  <p className="flex items-center gap-2 px-1 pt-1 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">
    {text}
    {badge && <PreviewBadge />}
  </p>
);

/**
 * Why no AI action may run on the note, or null: Not for AI (its vault's mark, or the note's), which wins, or an adult
 * vault while the server's adult mode is off (more AI providers spec §6.1).
 */
export function useBlocked(path: string): string | null {
  const { t } = useTranslation();
  const vault = useVaults().data?.find((v) => v.name === vaultOf(path));
  const marks = useFileMarks(path).notForAi;
  const { adultOff } = useResolvedFor(path);
  return isNotForAi(vault) ? t("ai.menu.notForAiVault") : marks.mine || marks.owner ? t("ai.menu.notForAiNote") : adultOff ? t("ai.menu.adultOff") : null;
}

/** The saved prompts run last that are still listed, at most `count`, most recent first (spec §2). */
export function useRecentPrompts(path: string, info: AiInfo, count = 3): AiPrompt[] {
  const recent = info.recentPrompts ?? [];
  const listed = usePrompts(vaultOf(path), recent.length > 0).data ?? [];
  return recent.flatMap((p) => listed.filter((prompt) => prompt.path === p)).slice(0, count);
}

const heading = (text: string, badge = false) => (
  <p className="flex items-center gap-2 px-1 pt-1 font-mono text-[0.6875rem] tracking-[0.08em] text-muted uppercase">
    {text}
    {badge && <PreviewBadge />}
  </p>
);

/**
 * The bee (AI actions spec §2): where the server offers AI actions, the note bar's Hand to agent becomes this menu of
 * the built-in actions, the three prompts last used and Custom prompt…, then AI actions… (the studio) and Hand to
 * agent… below them. Proofread, Fair copy, Summary and a prompt run at once, Translate… asks for the language first.
 * Not for AI (the vault's mark, or the note's), or an adult vault while adult mode is off, greys the AI items out, the
 * reason as their tooltip; so does a level that resolves to no model in this vault, for the items that would run at it.
 * Each item's chip names its level and the model it resolves to. Without a provider switched on they lead to Settings ›
 * External › LLM. Hand to agent stays as it was, with its own warning.
 */
export default function BeeMenu({ path, info, handoff, needsConnection }: { path: string; info: AiInfo; handoff: { state: HandoffState; open(): void }; needsConnection: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const start = useStartRun();
  const runPrompt = useRun();
  const blocked = useBlocked(path);
  const recent = useRecentPrompts(path, info);
  const keyed = connectedOn(info);
  const { resolved } = useResolvedFor(path);
  /** Why a run at `level` can't start here: nothing resolves to it (more AI providers spec §4, step 6). */
  const unresolved = (level: AiLevel) => (keyed && resolved && !resolved[level].name ? (resolved[level].reason ?? "") : null);

  const run = (action: AiAction) => {
    if (!keyed) return navigate("/settings/external/llm");
    if (action === "translate") return openPicker(path);
    start(path, action, levelOf(info, action));
  };
  const keyFirst = (then: () => void) => () => (keyed ? then() : navigate("/settings/external/llm"));
  const ai = { disabled: blocked !== null, title: blocked ?? undefined, needsConnection: true };

  const atLevel = (level: AiLevel, problem: string | null = null) => {
    const why = blocked ?? problem ?? unresolved(level);
    return { disabled: why !== null, title: why ?? undefined };
  };

  const items: MenuItem[] = [
    ...(keyed || blocked
      ? []
      : [{ id: "no-key", label: t("ai.menu.noKey"), icon: Languages, onSelect() {}, group: "actions", render: () => <p className="max-w-64 px-1 text-sm text-text-body">{t("ai.menu.noKey")}</p> }]),
    { id: "quick", label: t("ai.menu.quick"), icon: SpellCheck, onSelect() {}, group: "actions", render: () => heading(t("ai.menu.quick")) },
    ...actions.map(
      (action): MenuItem => ({
        id: action,
        label: t(`ai.actions.${action}`),
        icon: icons[action],
        ...ai,
        ...atLevel(levelOf(info, action)),
        group: "actions",
        onSelect: () => run(action),
        after: keyed && (
          <>
            {action === "translate" && info.targets[0] && <span className="text-[0.8125rem] text-muted">{t("ai.menu.last", { target: info.targets[0] })}</span>}
            <LevelChip level={levelOf(info, action)} resolved={resolved?.[levelOf(info, action)]} />
          </>
        ),
      }),
    ),
    { id: "prompts", label: t("ai.menu.prompts"), icon: MessageSquareText, onSelect() {}, group: "actions", render: () => heading(t("ai.menu.prompts"), true) },
    ...recent.map(
      (prompt): MenuItem => ({
        id: `prompt:${prompt.path}`,
        label: prompt.name,
        icon: MessageSquareText,
        ...ai,
        ...atLevel(promptLevelOf(info, prompt), prompt.problem),
        group: "actions",
        onSelect: keyFirst(() => runPrompt(path, { action: "prompt", level: promptLevelOf(info, prompt), prompt: { ref: { path: prompt.path }, name: prompt.name, mode: prompt.mode } })),
        after: keyed && <LevelChip level={promptLevelOf(info, prompt)} resolved={resolved?.[promptLevelOf(info, prompt)]} />,
      }),
    ),
    { id: "custom", label: t("ai.menu.custom"), icon: SquarePen, ...ai, group: "actions", onSelect: keyFirst(() => openPrompts(path)) },
    { id: "studio", label: t("ai.menu.studio"), icon: SlidersHorizontal, ...ai, group: "agent", onSelect: keyFirst(() => openStudio(path)) },
    { id: "handoff", label: t("ai.menu.handoff"), icon: BotMessageSquare, group: "agent", needsConnection, onSelect: handoff.open },
  ];

  return (
    <Menu
      label={t("ai.menu.label")}
      title={t("ai.menu.label")}
      items={items}
      placement="below"
      className={`${buttonClass} ${handoff.state === "none" ? "" : "text-accent-text"}`}
    >
      <Bee />
    </Menu>
  );
}
