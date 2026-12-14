// SPDX-License-Identifier: AGPL-3.0-or-later
import { useTranslation } from "react-i18next";

/** Each known source's letter and the words that say what its note is. */
const marks = {
  wikipedia: { letter: "W", label: "wikipedia.article.label" },
  zotero: { letter: "Z", label: "external.zotero.item.label" },
} as const;

const markOf = (type: string) => (Object.hasOwn(marks, type) ? marks[type as keyof typeof marks] : undefined);

/** What a note of the source `type` is, in words (an i18n key); null for a source this version doesn't know. */
export const sourceLabel = (type: string) => markOf(type)?.label ?? null;

/**
 * An external note's mark, wherever a note is listed or linked (external notes design §6, Zotero items design §7.2): an
 * article's W, a Zotero item's Z, in the sources' colour, plain letters in our own type, never the sources' logos. It
 * says what it is in words, so colour isn't the only sign. A source type this version doesn't know has none. `hidden`:
 * where words beside it say the same, it isn't said twice to assistive technology.
 */
export default function SourceMark({ type, size = 14, hidden = false }: { type: string; size?: number; hidden?: boolean }) {
  const { t } = useTranslation();
  const mark = markOf(type);
  if (!mark) return null;
  return (
    <span
      {...(hidden ? { "aria-hidden": true } : { role: "img", "aria-label": t(mark.label) })}
      data-source={type}
      style={{ width: size + 2, height: size + 2, fontSize: size * 0.7 }}
      className="inline-flex flex-none items-center justify-center rounded-[5px] border-[1.5px] border-current leading-none font-bold text-kind-source"
    >
      {mark.letter}
    </span>
  );
}
