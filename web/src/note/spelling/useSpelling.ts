// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, type RefObject } from "react";
import { i18n } from "../../i18n/i18n";
import { useDeviceState } from "../../queries/deviceState";
import type { SourceArea } from "../sourceArea";
import { detectedLanguages, paragraphLanguages, userLanguages } from "./detect";
import { languagesEdit, noteLanguages } from "./languageProperty";
import type { Spelling } from "./SpellingTools";

/**
 * Spell checking for the note in Write mode (ADR 0119): on or off for this note on this device, in the languages
 * its `lang` names or, without one, those detected among the person's; and the languages for the editor, the first
 * the one paragraphs fall back to.
 */
export function useSpelling(path: string, value: string, area: RefObject<SourceArea | null>): { spelling: Spelling; editor: string[] | null } {
  const [on, setOn] = useDeviceState(`spelling:${path}`, false);
  const named = useMemo(() => noteLanguages(value), [value]);
  const candidates = named ?? userLanguages(i18n.language, typeof navigator === "undefined" ? [] : navigator.languages ?? []);
  const detected = useMemo(
    () => (on && !named ? detectedLanguages(paragraphLanguages(value, candidates)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [on, named, value, candidates.join(" ")],
  );
  const languages = named ?? (detected.length ? detected : candidates.slice(0, 1));
  const onLanguages = (next: string[] | null) => {
    const a = area.current;
    if (!a) return;
    const edit = languagesEdit(a.value, next, a.selectionStart, a.selectionEnd);
    if (edit) a.edit(edit);
  };
  return {
    spelling: { on, toggle: () => setOn(!on), languages, set: !!named, onLanguages },
    editor: on ? (named ?? [...languages, ...candidates.filter((c) => !languages.includes(c))]) : null,
  };
}
