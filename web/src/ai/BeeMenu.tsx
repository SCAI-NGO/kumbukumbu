// SPDX-License-Identifier: AGPL-3.0-or-later
import { BookOpenCheck, BotMessageSquare, FileText, Languages, SpellCheck, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { isNotForAi, useFileMarks, useVaults } from "../api/notes";
import { vaultOf } from "../api/paths";
import { Menu, type MenuItem } from "../components/Menu";
import type { HandoffState } from "../handoff/store";
import { actions, levelOf, type AiAction, type AiInfo, type AiLevel } from "./api";
import { Bee } from "./Bee";
import { openPicker, useStartRun } from "./run";

const icons: Record<AiAction, LucideIcon> = { proofread: SpellCheck, "fair-copy": FileText, summary: BookOpenCheck, translate: Languages };

const buttonClass =
  "flex size-11 flex-none items-center justify-center rounded-[8px] text-muted hover:text-text disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-accent";

/** The level an action will run with, as a small chip at its row's end. */
export function LevelChip({ level }: { level: AiLevel }) {
  const { t } = useTranslation();
  return <span className="rounded-full border border-line px-2 py-0.5 font-mono text-[0.6875rem] text-text-body">{t(`ai.levels.${level}`)}</span>;
}

/**
 * The bee (AI actions spec §2): where the server offers AI actions, the note bar's Hand to agent becomes this menu of
 * the built-in actions, Hand to agent… below them. Proofread, Fair copy and Summary run at once, Translate… asks for
 * the language first. Not for AI (the vault's mark, or the note's) greys the actions out, the reason as their tooltip;
 * without a key they lead to Settings › External › LLM. Hand to agent stays as it was, with its own warning.
 */
export default function BeeMenu({ path, info, handoff, needsConnection }: { path: string; info: AiInfo; handoff: { state: HandoffState; open(): void }; needsConnection: boolean }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const start = useStartRun();
  const vault = useVaults().data?.find((v) => v.name === vaultOf(path));
  const marks = useFileMarks(path).notForAi;
  const blocked = isNotForAi(vault) ? t("ai.menu.notForAiVault") : marks.mine || marks.owner ? t("ai.menu.notForAiNote") : null;
  const keyed = info.keys.length > 0;

  const run = (action: AiAction) => {
    if (!keyed) return navigate("/settings/external/llm");
    if (action === "translate") return openPicker(path);
    start(path, action, levelOf(info, action));
  };

  const items: MenuItem[] = [
    ...(keyed || blocked
      ? []
      : [{ id: "no-key", label: t("ai.menu.noKey"), icon: Languages, onSelect() {}, group: "actions", render: () => <p className="max-w-64 px-1 text-sm text-text-body">{t("ai.menu.noKey")}</p> }]),
    ...actions.map(
      (action): MenuItem => ({
        id: action,
        label: t(`ai.actions.${action}`),
        icon: icons[action],
        disabled: blocked !== null,
        title: blocked ?? undefined,
        group: "actions",
        needsConnection: true,
        onSelect: () => run(action),
        after: keyed && (
          <>
            {action === "translate" && info.targets[0] && <span className="text-[0.8125rem] text-muted">{t("ai.menu.last", { target: info.targets[0] })}</span>}
            <LevelChip level={levelOf(info, action)} />
          </>
        ),
      }),
    ),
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
