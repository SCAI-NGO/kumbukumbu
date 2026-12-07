// SPDX-License-Identifier: AGPL-3.0-or-later
import { Ban } from "lucide-react";
import { useTranslation } from "react-i18next";
import { FLAGS, type FlagName } from "./api";
import FlagIcon, { flagLabel, flagName } from "./FlagIcon";

const COLOURS = FLAGS.filter((f) => f !== "done" && f !== "important");
const MARKS = ["done", "important"] as const;

// Literal class names, so that Tailwind finds them; white is a ring, as a white dot would vanish on a light scheme.
const dot: Record<(typeof COLOURS)[number], string> = {
  red: "bg-flag-red",
  green: "bg-flag-green",
  blue: "bg-flag-blue",
  purple: "bg-flag-purple",
  yellow: "bg-flag-yellow",
  white: "border-2 border-text",
};

/** A swatch's target, 32 px (spec §1: at least 24); the ring is the selection, the background the hover and focus (§0.4). */
const swatchClass = (selected: boolean) =>
  `flex size-8 flex-none items-center justify-center rounded-full hover:bg-surface focus-visible:outline-2 focus-visible:outline-accent ${selected ? "ring-2 ring-text" : ""}`;

const Divider = () => <span aria-hidden className="mx-0.5 h-5 w-px flex-none bg-line" />;

/**
 * The eight flags in one row (UX package spec §1, §9): six colours, a divider, Done and Important, and, to set a
 * note's flag, a divider and No flag. The flag that is set or filtered by wears a ring. One shared row for the note's
 * menu, Recent changes and History's Changes: `onPick` hears the flag chosen, `null` for No flag. As a filter
 * (`clears`), the swatch pressed again lets go, and there is no No flag.
 */
export default function FlagSwatches({ value, onPick, clears = false, label }: { value: FlagName | null; onPick(flag: FlagName | null): void; clears?: boolean; label?: string }) {
  const { t } = useTranslation();
  const pick = (flag: FlagName) => onPick(clears && value === flag ? null : flag);
  const swatch = (flag: FlagName, face: React.ReactNode) => (
    <button key={flag} type="button" aria-label={flagName(flag)} title={flagLabel(flag)} aria-pressed={value === flag} onClick={() => pick(flag)} className={swatchClass(value === flag)}>
      {face}
    </button>
  );
  return (
    <div role="group" aria-label={label ?? t("flags.flag")} className="flex items-center gap-0.5">
      {COLOURS.map((f) => swatch(f, <span aria-hidden className={`size-3.5 rounded-full ${dot[f]}`} />))}
      <Divider />
      {MARKS.map((f) => swatch(f, <FlagIcon flag={f} size={16} decorative />))}
      {!clears && (
        <>
          <Divider />
          <button type="button" aria-label={t("flags.none")} title={t("flags.none")} aria-pressed={value === null} onClick={() => onPick(null)} className={swatchClass(value === null)}>
            <Ban size={16} aria-hidden className="text-muted" />
          </button>
        </>
      )}
    </div>
  );
}
