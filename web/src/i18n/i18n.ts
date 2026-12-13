// SPDX-License-Identifier: AGPL-3.0-or-later
import i18next from "i18next";
import { useSyncExternalStore } from "react";
import { initReactI18next } from "react-i18next";
import { sendSetting } from "../settings/account";
import en from "./locales/en";

/** The languages of the interface (i18n design §2), each named in itself; `locale` is what dates and numbers follow. */
export const languages = [
  { code: "en", name: "English", locale: "en-GB" },
  { code: "de", name: "Deutsch", locale: "de-DE" },
  { code: "fr", name: "Français", locale: "fr-FR" },
  { code: "es", name: "Español", locale: "es-ES" },
  { code: "it", name: "Italiano", locale: "it-IT" },
  { code: "uk", name: "Українська", locale: "uk-UA" },
  { code: "bg", name: "Български", locale: "bg-BG" },
  { code: "ja", name: "日本語", locale: "ja-JP" },
  { code: "pt-BR", name: "Português (Brasil)", locale: "pt-BR" },
  { code: "ko", name: "한국어", locale: "ko-KR" },
  { code: "zh-TW", name: "中文（台灣）", locale: "zh-TW" },
  { code: "sw", name: "Kiswahili", locale: "sw-KE" },
] as const;

export type Language = (typeof languages)[number]["code"];
/** "system" follows the browser's languages, as the theme follows the system's. */
export type LanguageChoice = "system" | Language;

const storageKey = "kumbu.language";
export const isLanguage = (code: unknown): code is Language => languages.some((l) => l.code === code);

// English is in the bundle; the others load when chosen, so nobody downloads eleven languages they never read.
const loaders: Record<Exclude<Language, "en">, () => Promise<{ default: object }>> = {
  de: () => import("./locales/de"),
  fr: () => import("./locales/fr"),
  es: () => import("./locales/es"),
  it: () => import("./locales/it"),
  uk: () => import("./locales/uk"),
  bg: () => import("./locales/bg"),
  ja: () => import("./locales/ja"),
  "pt-BR": () => import("./locales/pt-BR"),
  ko: () => import("./locales/ko"),
  "zh-TW": () => import("./locales/zh-TW"),
  sw: () => import("./locales/sw"),
};

void i18next.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: en } },
  // The resources are in the bundle: ready as soon as this module is.
  initAsync: false,
  // React escapes what it renders.
  interpolation: { escapeValue: false },
  returnNull: false,
});

export const i18n = i18next;

/** The user's choice as this browser keeps it (the account's copy, settings/account.ts); storage may be blocked or hold anything. */
export function storedLanguage(): LanguageChoice {
  try {
    const kept = localStorage.getItem(storageKey);
    return isLanguage(kept) ? kept : "system";
  } catch {
    return "system";
  }
}

/** A language's main tag, `pt` of `pt-BR`: what spell checking, speech and Moment's names go by. */
export const mainTag = (code: string) => code.toLowerCase().split(/[-_]/)[0];

/**
 * The first of the browser's languages that the interface speaks, by its main tag (de-AT is German, pt-PT is the
 * Portuguese of Brazil, zh-CN the Chinese of Taiwan: the only one of each there is, and closer than English); else
 * English.
 */
export function browserLanguage(languageList: readonly (string | undefined)[] = navigator.languages?.length ? navigator.languages : [navigator.language]): Language {
  for (const tag of languageList) {
    // A browser (or a test's stand-in) may say none.
    if (typeof tag !== "string") continue;
    const spoken = languages.find((l) => mainTag(l.code) === mainTag(tag));
    if (spoken) return spoken.code;
  }
  return "en";
}

const listeners = new Set<() => void>();

/** A language's strings, loaded once; also for what is said in a note's own language (read-aloud). */
export async function loadLanguage(language: Language): Promise<void> {
  if (language !== "en" && !i18next.hasResourceBundle(language, "translation"))
    i18next.addResourceBundle(language, "translation", (await loaders[language]()).default);
}

async function show(language: Language): Promise<void> {
  await loadLanguage(language);
  await i18next.changeLanguage(language);
  document.documentElement.lang = language;
}

/** Keeps the choice and shows the interface in it, on every device the person signs in to. */
export async function applyLanguage(choice: LanguageChoice): Promise<void> {
  sendSetting({ language: choice });
  await adoptLanguage(choice);
}

/** As `applyLanguage`, without sending: the account's choice, kept as this browser's copy. */
export async function adoptLanguage(choice: LanguageChoice): Promise<void> {
  try {
    if (choice === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choice);
  } catch {
    // The language still applies for this visit.
  }
  listeners.forEach((l) => l());
  await show(choice === "system" ? browserLanguage() : choice);
}

/** At the start, before the first render: the chosen language, loaded. A language that fails to load leaves English. */
export async function startLanguage(): Promise<void> {
  const choice = storedLanguage();
  try {
    await show(choice === "system" ? browserLanguage() : choice);
  } catch {
    await show("en");
  }
}

export function useStoredLanguage(): LanguageChoice {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    storedLanguage,
  );
}

/** The locale for Intl's dates, numbers and lists in the interface's language. */
export function formatLocale(): string {
  return languages.find((l) => l.code === i18next.resolvedLanguage)?.locale ?? "en-GB";
}
