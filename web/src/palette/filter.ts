// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How well a text answers the query, ignoring case: 0 when it holds every word of the query and each starts a word of
 * it, 1 when it only holds every word, null when a word is missing. The link list's notes (`rankNotes`) and the templates
 * are ranked by it, the 0s first, then by name.
 */
export function wordMatch(query: string): (text: string) => 0 | 1 | null {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const starting = words.map((w) => new RegExp(`[^\\p{L}\\p{N}]${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "u"));
  return (text) => {
    const lower = text.toLowerCase();
    if (!words.every((w) => lower.includes(w))) return null;
    return words.every((w, i) => lower.startsWith(w) || starting[i].test(lower)) ? 0 : 1;
  };
}
