// SPDX-License-Identifier: AGPL-3.0-or-later
// What every AI result shows of its run (AI actions spec §8.2), a note's and a file's alike.
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { primaryButtonClass } from "../components/form";
import { formatLocale } from "../i18n/i18n";
import { levels, type AiLevel, type Resolved } from "./api";
import { Bee } from "./Bee";
import { effortText } from "./Levels";
import type { RunProgress } from "./run";

export const tabClass = (on: boolean) =>
  `flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-raised font-medium text-text" : "text-text-body hover:bg-surface-2"}`;
export const chipClass = (on: boolean) =>
  `min-h-9 rounded-full border px-3 text-sm focus-visible:outline-2 focus-visible:outline-accent ${on ? "border-accent bg-accent/15 font-medium text-text" : "border-line bg-surface-2 text-text-body hover:bg-raised"}`;
export const accentButtonClass = `${primaryButtonClass.replace("w-full ", "").replace("min-h-12", "min-h-11")} flex-none`;

export const isRunning = (run: Pick<RunProgress, "phase">) => run.phase === "thinking" || run.phase === "writing";

/** Run again at any level that resolves to a model; `blocked` says why none can run now. `children`: other ways to run it. */
export function RunAgain({ level, resolved, blocked = null, onRun, children }: { level: AiLevel; resolved: Record<AiLevel, Resolved> | undefined; blocked?: string | null; onRun(level: AiLevel): void; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("ai.result.runAgain")} className="flex flex-wrap items-center gap-1.5">
      <span className="text-sm text-muted">{t("ai.result.runAgain")}:</span>
      {levels.map((l) => {
        const none = resolved && !resolved[l].name ? (resolved[l].reason ?? "") : null;
        return (
          <button
            key={l}
            type="button"
            aria-pressed={l === level}
            disabled={none !== null || blocked !== null}
            title={none ?? blocked ?? undefined}
            onClick={() => onRun(l)}
            className={`${chipClass(l === level)} disabled:opacity-40`}
          >
            {t(`ai.levels.${l}`)}
          </button>
        );
      })}
      {children}
    </div>
  );
}

/** How far a run is, with its level, model, upstream and effort, the bee flying while it goes; `about`: what else it ran with. */
export function RunStatus({ run, about = [] }: { run: RunProgress; about?: (string | false | null)[] }) {
  const { t } = useTranslation();
  const running = isRunning(run);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);
  // Run again, the clock last read may lie before the new start.
  const seconds = Math.max(0, (run.endedAt ?? now) - run.startedAt) / 1000;
  const tenths = seconds.toLocaleString(formatLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const text = [
    running
      ? t(run.phase === "thinking" ? "ai.result.thinking" : "ai.result.writing", { seconds: Math.floor(seconds) })
      : t(run.phase === "done" ? "ai.result.done" : "ai.result.stopped", { seconds: tenths }),
    run.phase === "thinking" && run.thought > 0 && t("ai.result.thought", { chars: run.thought.toLocaleString(formatLocale()) }),
    ...about,
    t(`ai.levels.${run.level}`),
    run.model && run.upstream ? t("ai.via", { model: run.model, upstream: run.upstream }) : run.model,
    run.effort && effortText(t, run.effort),
    run.stop === "max_tokens" && t("ai.result.cutShort"),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-text-body">
      <Bee size={18} flying={running} writing={run.phase === "writing"} />
      <span className="min-w-0">{text}</span>
    </p>
  );
}
