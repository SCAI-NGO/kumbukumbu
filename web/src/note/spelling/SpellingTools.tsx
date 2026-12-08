// SPDX-License-Identifier: AGPL-3.0-or-later
import { Languages, ScanText, SpellCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Menu, type MenuItem } from "../../components/Menu";
import { DETECTABLE } from "./detect";

/** Spell checking's state in Write mode (ADR 0119), as the toolbars show it. */
export type Spelling = {
  /** On for this note on this device. */
  on: boolean;
  toggle(): void;
  /** The note's languages: its `lang`, or those detected in it, the one with the most text first. */
  languages: string[];
  /** Whether the note names them (`lang`), rather than they being detected. */
  set: boolean;
  /** Writes `lang` into the note's frontmatter; null takes it away, back to detecting. */
  onLanguages(languages: string[] | null): void;
};

/** A language by its own name ("Deutsch"), as the person who writes it knows it; the code where there is none. */
function autonym(code: string): string {
  try {
    return new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Keeps the focus, and the caret, in the editor while a button is pressed. */
const keepFocus = (e: { preventDefault(): void }) => e.preventDefault();

/**
 * The switch for spell checking and, while it is on, the chip with the note's languages: "Detected: English, Deutsch",
 * whose menu sets them in the frontmatter. `phone` sizes them for the bar above the keyboard.
 */
export default function SpellingTools({ spelling, phone = false }: { spelling: Spelling; phone?: boolean }) {
  const { t } = useTranslation();
  const { on, toggle, languages, set, onLanguages } = spelling;
  const names = languages.map(autonym).join(", ");
  const chip = t(set ? "note.spelling.set" : "note.spelling.detected", { languages: names });
  const items: MenuItem[] = [
    { label: t("note.spelling.detect"), icon: ScanText, checked: !set, onSelect: () => onLanguages(null) },
    ...[...new Set([...languages, ...DETECTABLE])].map((code) => {
      const checked = languages.includes(code);
      return {
        label: autonym(code),
        icon: Languages,
        checked,
        // A note is in one language at least.
        disabled: checked && languages.length === 1,
        group: "languages",
        onSelect: () => onLanguages(checked ? languages.filter((l) => l !== code) : [...languages, code]),
      };
    }),
  ];
  const size = phone ? "h-11 min-w-11 rounded-[10px] px-2.5" : "h-8 min-w-8 rounded-[6px]";
  return (
    <>
      <button
        type="button"
        aria-label={t("note.spelling.check")}
        title={t("note.spelling.check")}
        aria-pressed={on}
        onPointerDown={keepFocus}
        onMouseDown={keepFocus}
        onClick={toggle}
        className={`flex flex-none items-center justify-center text-muted hover:text-text aria-pressed:bg-surface-2 aria-pressed:text-accent-text focus-visible:outline-2 focus-visible:outline-accent ${size} ${phone ? "bg-surface-2" : "hover:bg-surface-2"}`}
      >
        <SpellCheck size={phone ? 18 : 17} strokeWidth={1.9} aria-hidden />
      </button>
      {on && (
        <Menu
          label={chip}
          title={t("note.spelling.menu")}
          items={[]}
          sections={[{ heading: t("note.spelling.menu"), items }]}
          placement={phone ? "above" : "below"}
          className={`flex flex-none items-center whitespace-nowrap px-2 text-xs text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent ${size}`}
        >
          {chip}
        </Menu>
      )}
    </>
  );
}
