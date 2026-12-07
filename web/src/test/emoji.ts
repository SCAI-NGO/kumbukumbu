// SPDX-License-Identifier: AGPL-3.0-or-later
import { vi } from "vitest";

/** A few emojis in the picker's format, as the build writes `<locale>.json` (vault icons design §4). */
export const emojiFile = (locale: string) => ({
  locale,
  categories: [
    { index: 0, label: locale === "de" ? "Smileys & Emotionen" : "Smileys & emotion" },
    { index: 3, label: locale === "de" ? "Tiere & Natur" : "Animals & nature" },
  ],
  skinTones: { light: "Light", "medium-light": "Medium-light", medium: "Medium", "medium-dark": "Medium-dark", dark: "Dark" },
  emojis: [
    { emoji: "😀", category: 0, label: locale === "de" ? "Grinsendes Gesicht" : "Grinning face", version: 1, tags: ["face", "grin"] },
    { emoji: "👋", category: 0, label: locale === "de" ? "Winkende Hand" : "Waving hand", version: 0.6, tags: ["wave"], skins: { light: "👋🏻", "medium-light": "👋🏼", medium: "👋🏽", "medium-dark": "👋🏾", dark: "👋🏿" } },
    { emoji: "🐱", category: 3, label: locale === "de" ? "Katzengesicht" : "Cat face", version: 0.6, tags: locale === "de" ? ["Katze"] : ["cat"] },
    { emoji: "🌱", category: 3, label: locale === "de" ? "Spross" : "Seedling", version: 0.6, tags: ["plant"] },
  ],
});

/**
 * Serves the emoji files, and gives jsdom the ResizeObserver the picker's grid measures itself with. Every other
 * request goes to `rest`, or fails as without a stub.
 */
export function serveEmojis(rest?: typeof fetch) {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const fetches: string[] = [];
  const fallback = globalThis.fetch;
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const file = url.match(/\/assets\/emoji-[0-9a-f]+\/(\w+)\.json$/);
    if (!file) return (rest ?? fallback)(input, init);
    fetches.push(url);
    return Promise.resolve(new Response(JSON.stringify(emojiFile(file[1])), { headers: { "Content-Type": "application/json" } }));
  });
  return fetches;
}
