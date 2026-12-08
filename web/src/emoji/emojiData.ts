// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EmojiData } from "frimousse";

/** The languages the build has emoji data for (vite.config.ts): the interface's but Bulgarian, which emojibase lacks. */
const locales = ["en", "de", "fr", "ja", "es", "it", "uk", "pt", "ko", "zh-hant"];
/** Emojibase's name where it differs from the interface's: the one Portuguese it has, Traditional Chinese by its script. */
const emojibase: Record<string, string> = { "pt-BR": "pt", "zh-TW": "zh-hant" };

const loaded = new Map<string, Promise<EmojiData>>();

/**
 * The picker's emojis in `locale` (vault icons design §4): the app's own file under /assets, which the app shell keeps
 * for offline use, never a CDN. Only those this device can draw: an emoji newer than its font would show as boxes.
 */
export function emojiData(locale: string): Promise<EmojiData> {
  const named = emojibase[locale] ?? locale;
  const lang = locales.includes(named) ? named : "en";
  let data = loaded.get(lang);
  if (!data) {
    data = fetch(`${__EMOJI_DATA__}${lang}.json`)
      .then((response) => {
        if (!response.ok) throw new Error(`Emoji data: ${response.status}`);
        return response.json() as Promise<EmojiData>;
      })
      .then(drawable);
    // A failed read is tried again the next time the picker opens.
    data.catch(() => loaded.delete(lang));
    loaded.set(lang, data);
  }
  return data;
}

/** The emojis of the newest version this device draws, and flags where it draws them (as Frimousse's own loader). */
function drawable(data: EmojiData): EmojiData {
  const draws = drawer();
  if (!draws) return data;
  const firstOf = new Map<number, string>();
  for (const e of data.emojis) if (!firstOf.has(e.version)) firstOf.set(e.version, e.emoji);
  const versions = [...firstOf.keys()].sort((a, b) => b - a);
  const newest = versions.find((v) => draws(firstOf.get(v)!)) ?? versions.at(-1) ?? 0;
  const flags = draws("🇪🇺");
  return { ...data, emojis: data.emojis.filter((e) => e.version <= newest && (flags || !e.countryFlag)) };
}

/**
 * Whether an emoji is drawn in colour: a glyph the font lacks is drawn in the fill colour (or as two letters, wider),
 * a colour emoji the same in any. Null where there is no canvas to draw on (the tests): then every emoji is kept.
 */
function drawer(): ((emoji: string) => boolean) | null {
  if (typeof navigator !== "undefined" && /jsdom/.test(navigator.userAgent)) return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.font = "2px 'Apple Color Emoji', 'Noto Color Emoji', 'Twemoji Mozilla', 'Android Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol', EmojiSymbols, sans-serif";
  g.textBaseline = "middle";
  const pixels = (colour: string, emoji: string) => {
    g.clearRect(0, 0, 2, 2);
    g.fillStyle = colour;
    g.fillText(emoji, 0, 0);
    return g.getImageData(0, 0, 2, 2).data;
  };
  return (emoji) => {
    if (g.measureText(emoji).width >= 4) return false;
    const blue = pixels("#00f", emoji);
    const red = pixels("#f00", emoji);
    return blue.every((v, i) => v === red[i]);
  };
}
