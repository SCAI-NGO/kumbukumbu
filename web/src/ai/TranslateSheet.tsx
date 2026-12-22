// SPDX-License-Identifier: AGPL-3.0-or-later
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { inputClass, labelClass, primaryButtonClass } from "../components/form";
import { Sheet } from "../components/Sheet";
import { languages } from "../i18n/i18n";
import { levelOf, useAi } from "./api";
import { OnSelection } from "./OnSelection";
import { closePicker, useAiRun, useStartRun, type RangeAt } from "./run";

const chipClass =
  "min-h-9 rounded-full border border-line bg-surface-2 px-3 text-sm text-text hover:bg-raised focus-visible:outline-2 focus-visible:outline-accent";

/** The Translate picker of the note it was opened for, rendered once by the shell. */
export default function TranslateHost() {
  const picking = useAiRun((s) => s.picking);
  return picking ? <TranslateSheet key={picking.path} path={picking.path} on={picking.on} /> : null;
}

/**
 * Translate's language picker (AI actions spec §5.4): "To", filled with the last target; the person's own targets,
 * most recent first, and the interface's languages in their own names, each a chip that fills the field. Anything can
 * be typed: a dialect, a register, "plain English for a 12-year-old".
 */
function TranslateSheet({ path, on }: { path: string; on?: RangeAt | null }) {
  const { t } = useTranslation();
  const info = useAi().data;
  const start = useStartRun();
  // Run again keeps the level the run had; from the menu, the one Translate last ran with.
  const level = useAiRun((s) => (s.run?.path === path && s.run.action === "translate" ? s.run.level : null));
  const [to, setTo] = useState(info?.targets[0] ?? "");
  if (!info) return null;
  const target = to.trim();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (target) start(path, "translate", level ?? levelOf(info, "translate"), target.slice(0, 100), on);
  };

  return (
    <Sheet title={t("ai.translate.title")} onClose={closePicker}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <OnSelection path={path} on={on} />
        <TargetField to={to} onChange={setTo} targets={info.targets} />
        <button type="submit" disabled={!target} className={primaryButtonClass}>
          {t("ai.translate.run")}
        </button>
      </form>
    </Sheet>
  );
}

/** Translate's "To" and its chips: the person's own targets and the interface's languages; the studio has them too. */
export function TargetField({ to, onChange, targets }: { to: string; onChange(to: string): void; targets: string[] }) {
  const { t } = useTranslation();
  const id = useId();
  const target = to.trim();
  const chips = (heading: string, names: readonly string[]) =>
    names.length > 0 && (
      <div role="group" aria-labelledby={`${id}-${heading}`} className="flex flex-col gap-1.5">
        <span id={`${id}-${heading}`} className={labelClass}>
          {t(heading === "own" ? "ai.translate.own" : "ai.translate.languages")}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {names.map((name) => (
            <button key={name} type="button" aria-pressed={name === target} onClick={() => onChange(name)} className={chipClass}>
              {name}
            </button>
          ))}
        </div>
      </div>
    );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-to`} className={labelClass}>
          {t("ai.translate.to")}
        </label>
        <input id={`${id}-to`} value={to} maxLength={100} onChange={(e) => onChange(e.target.value)} className={inputClass} />
      </div>
      {chips("own", targets)}
      {chips(
        "languages",
        languages.map((l) => l.name),
      )}
    </>
  );
}
