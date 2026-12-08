// SPDX-License-Identifier: AGPL-3.0-or-later

/** An image's size as an embed gives it, in CSS pixels: a width, and a height where both are given (ADR 0115). */
export type EmbedSize = { width: number; height: number | null };

const size = /^\s*(\d{1,5})(?:x(\d{1,5}))?\s*$/;

/** The size a `|300` or `|300x200` names, null for anything else (an alias, a zero). */
export function sizeOf(text: string): EmbedSize | null {
  const m = size.exec(text);
  if (!m) return null;
  const width = Number(m[1]);
  const height = m[2] === undefined ? null : Number(m[2]);
  return width > 0 && height !== 0 ? { width, height } : null;
}

/** The part after an embed's last `|`: a wiki embed's alias, a Markdown image's alt (`![Pump|300](…)`). */
function lastPart(raw: string): string | null {
  const wiki = /^!\[\[([\s\S]*)\]\]$/.exec(raw);
  const text = wiki ? wiki[1] : /^!\[([^\]]*)\]/.exec(raw)?.[1];
  if (text === undefined) return null;
  const bar = text.lastIndexOf("|");
  return bar < 0 ? null : text.slice(bar + 1);
}

/** The size an image embed (`![[shot.png|300]]`, `![alt|300x200](shot.png)`) gives, null for none. */
export function embedSize(raw: string): EmbedSize | null {
  const part = lastPart(raw);
  return part === null ? null : sizeOf(part);
}

/** A label or alt without the size it ends with (`Pump|300` → `Pump`); as it was without one. */
export function withoutSize(text: string): string {
  const bar = text.lastIndexOf("|");
  return bar >= 0 && sizeOf(text.slice(bar + 1)) ? text.slice(0, bar).replace(/\\$/, "") : text;
}
