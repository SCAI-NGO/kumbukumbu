// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it } from "vitest";
import { applyLanguage, browserLanguage, formatLocale, i18n, languages, storedLanguage } from "./i18n";
import en from "./locales/en";
import de from "./locales/de";
import fr from "./locales/fr";
import es from "./locales/es";
import it_ from "./locales/it";
import uk from "./locales/uk";
import bg from "./locales/bg";
import ja from "./locales/ja";

const translations = { de, fr, es, it: it_, uk, bg, ja } as const;

function flatten(tree: object, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === "string") out.set(prefix + key, value);
    else for (const [k, v] of flatten(value as object, `${prefix}${key}.`)) out.set(k, v);
  }
  return out;
}

const pluralSuffix = /_(zero|one|two|few|many|other)$/;
const values = (text: string) => [...text.matchAll(/\{\{\s*([\w.]+)/g)].map((m) => m[1]).sort();
const tags = (text: string) => [...text.matchAll(/<\/?(\w+)\s*\/?>/g)].map((m) => m[0].replace(/\s/g, "")).sort();
const source = flatten(en);
const pluralBases = new Set([...source.keys()].filter((k) => pluralSuffix.test(k)).map((k) => k.replace(pluralSuffix, "")));

describe.each(Object.entries(translations))("%s", (code, messages) => {
  const said = flatten(messages);
  const locale = languages.find((l) => l.code === code)!.locale;
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;

  it("says every key of English", () => {
    const missing = [...source.keys()].filter((k) => !pluralSuffix.test(k) && !said.get(k)?.trim());
    expect(missing).toEqual([]);
  });

  it("says each plural in every form its language needs", () => {
    const missing = [...pluralBases].flatMap((base) => categories.filter((c) => !said.get(`${base}_${c}`)?.trim()).map((c) => `${base}_${c}`));
    expect(missing).toEqual([]);
  });

  it("says nothing English doesn't", () => {
    const extra = [...said.keys()].filter((k) => !source.has(k) && !pluralBases.has(k.replace(pluralSuffix, "")));
    expect(extra).toEqual([]);
  });

  it("keeps every {{value}} and <tag> of English", () => {
    const differ = [...said].filter(([key, text]) => {
      const original = source.get(key) ?? source.get(key.replace(pluralSuffix, "_other"))!;
      // A plural form may leave the count out where the words say it ("one note", "eine Notiz").
      const own = values(text).filter((v) => v !== "count");
      const theirs = values(original).filter((v) => v !== "count");
      return own.join() !== theirs.join() || tags(text).join() !== tags(original).join();
    });
    expect(differ.map(([key]) => key)).toEqual([]);
  });
});

describe("browserLanguage", () => {
  it("takes the first language spoken, by its main tag", () => {
    expect(browserLanguage(["pt-PT", "de-AT", "en-GB"])).toBe("de");
    expect(browserLanguage(["uk-UA", "ru-RU"])).toBe("uk");
    expect(browserLanguage(["es-MX"])).toBe("es");
    expect(browserLanguage(["ja"])).toBe("ja");
  });

  it("falls back to English", () => {
    expect(browserLanguage(["nl", "pt-BR"])).toBe("en");
    expect(browserLanguage([])).toBe("en");
    expect(browserLanguage([undefined])).toBe("en");
  });
});

describe("applyLanguage", () => {
  afterEach(async () => {
    await applyLanguage("system");
    await i18n.changeLanguage("en");
  });

  it("keeps the choice, loads the language and formats in it", async () => {
    await applyLanguage("de");
    expect(storedLanguage()).toBe("de");
    expect(i18n.t("common.cancel")).toBe("Abbrechen");
    expect(document.documentElement.lang).toBe("de");
    expect(formatLocale()).toBe("de-DE");
  });

  it("forgets the choice to follow the browser again", async () => {
    await applyLanguage("fr");
    await applyLanguage("system");
    expect(storedLanguage()).toBe("system");
  });

  it("ignores a stored value that is no language", () => {
    localStorage.setItem("kumbu.language", "klingon");
    expect(storedLanguage()).toBe("system");
  });
});
