// SPDX-License-Identifier: AGPL-3.0-or-later
import { Languages, ScanText, SpellCheck } from "lucide-react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Menu, type MenuItem, type MenuSection } from "../../components/Menu";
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
 * whose menu sets them in the frontmatter: the editor toolbar's.
 */
export default function SpellingTools({ spelling }: { spelling: Spelling }) {
  const { t } = useTranslation();
  const { on, toggle } = spelling;
  const chip = chipText(spelling, t);
  const items = languageItems(spelling, t);
  const size = "h-8 min-w-8 rounded-[6px]";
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
        className={`flex flex-none items-center justify-center text-muted hover:bg-surface-2 hover:text-text aria-pressed:bg-surface-2 aria-pressed:text-accent-text focus-visible:outline-2 focus-visible:outline-accent ${size}`}
      >
        <SpellCheck size={17} strokeWidth={1.9} aria-hidden />
      </button>
      {on && (
        <Menu
          label={chip}
          title={t("note.spelling.menu")}
          items={[]}
          sections={[{ heading: t("note.spelling.menu"), items }]}
          placement="below"
          className={`flex flex-none items-center whitespace-nowrap px-2 text-xs text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-2 focus-visible:outline-accent ${size}`}
        >
          {chip}
        </Menu>
      )}
    </>
  );
}

/**
 * The phone bar's spell check (grouped phone toolbar spec): one button, accented while on, whose menu turns it on or off
 * and, while on, sets the note's languages under the chip's text ("Detected: English, Deutsch").
 */
export function SpellingMenu({ spelling }: { spelling: Spelling }) {
  const { t } = useTranslation();
  const { on, toggle } = spelling;
  const sections: MenuSection[] = [
    { heading: t("note.spelling.check"), items: [{ label: t("note.spelling.check"), icon: SpellCheck, checked: on, onSelect: toggle }] },
    ...(on ? [{ heading: chipText(spelling, t), items: languageItems(spelling, t) }] : []),
  ];
  return (
    <Menu
      label={on ? `${t("note.spelling.check")}: ${chipText(spelling, t)}` : t("note.spelling.check")}
      title={t("note.spelling.check")}
      items={[]}
      sections={sections}
      placement="above"
      className={`flex h-11 w-10 flex-none items-center justify-center rounded-[10px] focus-visible:outline-2 focus-visible:outline-accent ${on ? "bg-accent/15 text-accent-text" : "bg-surface-2 text-text"}`}
    >
      <SpellCheck size={18} strokeWidth={1.8} aria-hidden />
    </Menu>
  );
}

const chipText = ({ languages, set }: Spelling, t: TFunction) => t(set ? "note.spelling.set" : "note.spelling.detected", { languages: languages.map(autonym).join(", ") });

/** Detect among my languages, then each language, ticked where the note is in it. */
function languageItems({ languages, set, onLanguages }: Spelling, t: TFunction): MenuItem[] {
  return [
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
}
