// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Edit } from "./textEdit";

const LINK = /^\[[^\]\n]*\]\([^)\n]*\)$/;

/**
 * A URL pasted onto selected text (gap report W6): the selection becomes `[text](url)`, the caret after it. Only one
 * web or mail address, onto text of one line that isn't an address or a link itself; anything else pastes as usual.
 */
export function linkPaste(value: string, start: number, end: number, pasted: string): Edit | null {
  const url = pasted.trim();
  const selected = value.slice(start, end);
  if (start === end || selected.includes("\n") || !isAddress(url)) return null;
  if (isAddress(selected.trim()) || LINK.test(selected.trim())) return null;
  // CommonMark takes a destination with spaces or brackets only between < and >.
  const destination = /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
  const link = `[${selected}](${destination})`;
  return { start, end, text: link, selStart: start + link.length, selEnd: start + link.length };
}

function isAddress(text: string): boolean {
  if (!/^(https?:\/\/|mailto:)\S+$/i.test(text)) return false;
  try {
    return !!new URL(text);
  } catch {
    return false;
  }
}
