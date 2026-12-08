// SPDX-License-Identifier: AGPL-3.0-or-later
// A note's words (W3) and its word goal (W12): a quiet line at its end in Read mode, the selection's in Write mode.
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { countNote, countText, wordGoal } from "./wordCount";

const useNumber = () => {
  const { i18n } = useTranslation();
  return useMemo(() => new Intl.NumberFormat(i18n.language).format, [i18n.language]);
};

/** The note's count at its end: words (of the goal, where its frontmatter sets one), characters, minutes; not on paper. */
export function WordCountLine({ body, frontmatter }: { body: string; frontmatter: string | null }) {
  const { t } = useTranslation();
  const number = useNumber();
  const count = useMemo(() => countNote(body), [body]);
  const goal = wordGoal(frontmatter);
  if (count.words === 0 && goal === null) return null;
  const reached = goal !== null && count.words >= goal;
  const rest = [
    t("note.words.characters", { count: count.characters, n: number(count.characters) }),
    ...(count.minutes > 0 ? [t("note.words.minutes", { count: count.minutes, n: number(count.minutes) })] : []),
  ].join(" · ");
  return (
    <p aria-label={t("note.words.label")} data-word-count className="mt-8 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[0.75rem] text-dim print:hidden">
      {goal !== null && (
        <meter min={0} max={goal} value={Math.min(count.words, goal)} aria-hidden className="h-1.5 w-24 [&::-moz-meter-bar]:bg-accent [&::-webkit-meter-bar]:rounded-full [&::-webkit-meter-bar]:bg-surface-2 [&::-webkit-meter-optimum-value]:rounded-full [&::-webkit-meter-optimum-value]:bg-accent" />
      )}
      <span>
        {goal !== null ? (
          <span className={reached ? "text-accent-text" : undefined}>
            {t("note.words.goal", { n: number(count.words), goal: number(goal) })}
            {reached && ` · ${t("note.words.reached")}`}
          </span>
        ) : (
          t("note.words.words", { count: count.words, n: number(count.words) })
        )}
        {` · ${rest}`}
      </span>
    </p>
  );
}

/** While text is selected in Write mode, its words, at the bottom right of the text; it never takes the pointer. */
export function SelectionCount({ text }: { text: string }) {
  const { t } = useTranslation();
  const number = useNumber();
  const words = useMemo(() => countText(text).words, [text]);
  return (
    <span role="status" className="pointer-events-none absolute right-3 bottom-3 z-[2] rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[0.75rem] text-muted shadow-sm">
      {text && t("note.words.selected", { count: words, n: number(words) })}
    </span>
  );
}
