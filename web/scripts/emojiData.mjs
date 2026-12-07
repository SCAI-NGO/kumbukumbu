// SPDX-License-Identifier: AGPL-3.0-or-later
// The emoji picker's data (vault icons design §4): emojibase's, per language of the interface, turned at build time into
// what Frimousse's picker reads, and nothing more (no code points, orders or shortcodes), so the app shell keeps a few
// hundred kilobytes per language rather than a megabyte. The same steps as Frimousse's own loader takes at run time.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const toneNames = ["none", "light", "medium-light", "medium", "medium-dark", "dark"];
const capitalised = (text) => text.charAt(0).toUpperCase() + text.slice(1);

/** Frimousse's data for `locale` (an emojibase locale: en, de, fr, ja), as a JSON string. */
export function emojiData(root, locale) {
  const folder = join(dirname(createRequire(join(root, "package.json")).resolve("emojibase-data/package.json")), locale);
  const emojis = JSON.parse(readFileSync(join(folder, "data.json"), "utf8"));
  const messages = JSON.parse(readFileSync(join(folder, "messages.json"), "utf8"));
  const flags = new Set(messages.subgroups.filter((s) => s.key === "country-flag" || s.key === "subdivision-flag").map((s) => s.order));
  const data = {
    locale,
    emojis: emojis
      .filter((e) => "group" in e)
      .map((e) => {
        const toned = e.skins?.filter((s) => typeof s.tone === "number");
        const aliases = e.skins?.filter((s) => Array.isArray(s.tone)).map((s) => s.emoji);
        return {
          emoji: e.emoji,
          category: e.group,
          version: e.version,
          label: capitalised(e.label),
          tags: e.tags ?? [],
          ...(flags.has(e.subgroup) ? { countryFlag: true } : {}),
          ...(toned?.length ? { skins: Object.fromEntries(toned.map((s) => [toneNames[s.tone], s.emoji])) } : {}),
          ...(aliases?.length ? { aliases } : {}),
        };
      }),
    categories: messages.groups.filter((g) => g.key !== "component").map((g) => ({ index: g.order, label: capitalised(g.message) })),
    skinTones: Object.fromEntries(messages.skinTones.map((t) => [t.key, capitalised(t.message)])),
  };
  return JSON.stringify(data);
}
