// SPDX-License-Identifier: AGPL-3.0-or-later
// Each paragraph's language, for the browser's spell checking (ADR 0119): told by the commonest words, among the
// person's languages only, so that a short paragraph has a few to choose from rather than every language there is.

import { frontmatterEnd } from "../frontmatterText";

/**
 * The commonest function words of each language the app speaks, with their Zipf frequency (log10 of occurrences
 * per billion words), rounded from wordfreq's lists. A word scores what its frequency is above 4, so "the" (7.7)
 * weighs far more than "about" (6.4); a word two languages share scores in both.
 */
const WORDS: Record<string, Record<string, number>> = {
  en: words("the 7.7 of 7.4 and 7.4 to 7.4 a 7.3 in 7.3 i 7.1 is 7.1 that 7.1 it 7.0 you 7.0 for 7.0 this 6.9 on 6.9 with 6.8 was 6.8 are 6.8 be 6.8 not 6.8 as 6.7 have 6.7 but 6.7 at 6.7 we 6.6 they 6.6 he 6.6 what 6.6 my 6.6 so 6.6 from 6.5 or 6.5 by 6.5 will 6.5 can 6.5 if 6.5 all 6.5 an 6.5 there 6.4 would 6.4 about 6.4 has 6.3 been 6.3 were 6.3 which 6.2 she 6.2 their 6.2 when 6.4 your 6.5 one 6.5"),
  de: words("die 7.3 der 7.2 und 7.2 in 7.0 das 6.9 ist 6.9 ich 6.9 den 6.8 nicht 6.8 von 6.7 zu 6.7 mit 6.7 es 6.7 sich 6.6 auf 6.6 ein 6.6 sie 6.6 für 6.5 eine 6.5 auch 6.5 dem 6.5 du 6.5 des 6.4 im 6.4 als 6.4 er 6.4 wir 6.4 an 6.3 dass 6.3 wie 6.3 hat 6.2 aus 6.2 sind 6.2 noch 6.2 war 6.2 aber 6.2 ja 6.2 wenn 6.2 nach 6.1 wird 6.1 nur 6.1 bei 6.0 oder 6.0 mir 6.0 kann 6.0 über 6.0 einen 6.1 man 6.2 so 6.4 am 6.2"),
  fr: words("de 7.5 la 7.3 le 7.2 et 7.2 les 7.1 à 7.0 des 6.9 est 6.9 que 6.9 je 6.9 en 6.8 un 6.8 il 6.8 l 6.8 d 6.6 pas 6.7 une 6.6 du 6.6 qui 6.6 pour 6.6 dans 6.6 ce 6.6 vous 6.6 ne 6.5 sur 6.4 au 6.4 se 6.4 on 6.4 avec 6.3 plus 6.3 par 6.3 nous 6.3 mais 6.3 elle 6.2 sont 6.1 comme 6.1 ou 6.0 y 6.0 très 5.9 aux 5.9 ont 5.9 cette 5.9 été 5.9 c 6.5 qu 6.3 n 6.3 j 6.3"),
  es: words("de 7.5 la 7.2 que 7.2 el 7.1 en 7.0 y 7.0 a 7.0 no 6.9 los 6.8 se 6.7 es 6.7 del 6.6 las 6.6 un 6.6 por 6.6 lo 6.6 con 6.5 una 6.5 para 6.5 me 6.5 su 6.4 como 6.4 yo 6.4 al 6.3 más 6.3 pero 6.3 está 6.3 ya 6.2 le 6.1 o 6.1 esta 6.1 muy 6.1 hay 6.1 todo 6.1 sus 6.0 este 6.0 sí 6.0 porque 6.0 son 6.0 eso 6.0 también 5.9"),
  it: words("di 7.2 che 7.1 e 7.1 il 6.9 la 6.9 è 6.9 non 6.9 a 6.8 in 6.7 per 6.6 un 6.6 una 6.5 si 6.5 del 6.4 le 6.4 i 6.4 con 6.4 da 6.4 ma 6.4 mi 6.4 l 6.6 della 6.3 sono 6.3 come 6.3 ho 6.3 ha 6.3 ci 6.3 lo 6.2 più 6.2 gli 6.2 se 6.2 io 6.2 anche 6.1 questo 6.1 al 6.0 nel 6.0 alla 6.0 o 6.0 dei 6.0 cosa 6.0 molto 5.9"),
  uk: words("і 6.9 в 6.9 на 6.8 не 6.8 що 6.8 з 6.6 у 6.5 до 6.4 та 6.4 це 6.4 я 6.4 як 6.3 за 6.3 від 6.1 для 6.1 він 6.0 й 6.0 але 6.0 про 6.0 так 6.0 по 6.0 ми 6.0 його 6.0 є 6.0 все 5.9 вже 5.9 ви 5.9 ще 5.9 щоб 5.8 мене 5.8 коли 5.8 які 5.8 або 5.7 також 5.7 дуже 5.7 яка 5.7 бо 5.6 тому 5.6 якщо 5.6 був 5.6 лише 5.5"),
  pt: words("de 7.4 a 7.1 que 7.1 o 7.1 e 7.0 do 6.8 da 6.8 em 6.7 um 6.6 para 6.6 é 6.6 com 6.5 não 6.6 uma 6.4 os 6.4 no 6.4 se 6.4 na 6.3 por 6.3 mais 6.2 as 6.2 dos 6.1 como 6.1 mas 6.1 foi 6.0 ao 6.0 ele 6.0 das 6.0 tem 6.0 à 5.9 seu 5.9 sua 5.9 ou 5.9 ser 5.9 quando 5.8 muito 5.8 há 5.7 nos 5.7 já 5.8 está 5.8 eu 6.0 também 5.7 só 5.7 pelo 5.6 pela 5.6 isso 5.9 você 5.9 vou 5.5"),
  sw: words("na 6.9 ya 6.9 wa 6.8 kwa 6.7 za 6.4 la 6.4 katika 6.3 ni 6.6 kuwa 6.2 hiyo 5.9 hii 6.0 cha 6.0 kama 6.1 lakini 5.9 pia 5.9 kwamba 5.9 hata 5.7 sana 5.7 huu 5.6 yake 6.0 wake 5.9 hilo 5.6 hapa 5.6 tu 5.7 au 5.9 baada 5.7 kabla 5.5 kutoka 5.8 hadi 5.6 bado 5.5 sasa 5.7 mimi 5.7 wewe 5.4 yeye 5.5 sisi 5.5 wao 5.6 nini 5.6 vya 5.8 zake 5.4 pamoja 5.6"),
  bg: words("на 7.0 и 7.0 е 6.9 да 6.9 в 6.7 се 6.7 не 6.7 за 6.6 от 6.5 че 6.5 това 6.4 с 6.3 са 6.3 ще 6.3 по 6.2 си 6.2 ми 6.2 аз 6.2 но 6.1 като 6.1 има 6.1 ти 6.1 до 6.0 му 6.0 той 6.0 беше 6.0 много 6.0 как 5.9 може 5.9 или 5.8 там 5.8 които 5.8 тя 5.8 вече 5.8 който 5.7 след 5.7 при 5.7 ние 5.7 защото 5.7 във 5.6 със 5.6"),
};

function words(list: string): Record<string, number> {
  const parts = list.split(" ");
  const table: Record<string, number> = {};
  for (let i = 0; i < parts.length; i += 2) table[parts[i]] = Number(parts[i + 1]);
  return table;
}

/** The languages detection tells apart; Japanese, Korean and Chinese by their scripts, the others by their words. */
export const DETECTABLE = [...Object.keys(WORDS), "ja", "ko", "zh"];

const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/gu;
const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu;
const hangul = /\p{Script=Hangul}/gu;
const han = /\p{Script=Han}/gu;
const cyrillic = /\p{Script=Cyrillic}/gu;
const letter = /\p{L}/gu;
const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0;

/** The language among `candidates` a paragraph is in, or null where the words leave it open. */
function detect(text: string, candidates: string[]): string | null {
  const letters = count(text, letter);
  if (!letters) return null;
  if (candidates.includes("ko") && count(text, hangul) / letters > 0.3) return "ko";
  // Kanji alone are Chinese where Chinese is among the languages; kana make it Japanese.
  if (candidates.includes("ja") && count(text, japanese) / letters > 0.3 && (count(text, kana) > 0 || !candidates.includes("zh"))) return "ja";
  if (candidates.includes("zh") && count(text, han) / letters > 0.3) return "zh";
  // The script narrows the choice: Cyrillic words are no evidence for a Latin language, nor the other way round.
  const inCyrillic = count(text, cyrillic) / letters > 0.5;
  const scores = candidates
    .filter((c) => WORDS[c] && (c === "uk" || c === "bg") === inCyrillic)
    .map((c) => ({ lang: c, score: 0 }));
  for (const word of text.toLowerCase().split(/[^\p{L}]+/u)) {
    for (const s of scores) {
      const zipf = WORDS[s.lang][word];
      if (zipf) s.score += zipf - 4;
    }
  }
  scores.sort((a, b) => b.score - a.score);
  const [best, second] = scores;
  // Enough evidence, and clearly ahead: about two common words' worth, and a fifth more than the runner-up.
  if (!best || best.score < 4) return null;
  if (second && best.score - second.score < Math.max(2, best.score * 0.2)) return null;
  return best.lang;
}

/** A paragraph's place in the text and its language. */
export type Paragraph = { from: number; to: number; lang: string };

/**
 * The note's paragraphs (runs of lines between blank ones, without the frontmatter and fenced code) with the
 * language each is in, among `candidates`: where the words leave it open, the previous paragraph's, or at the
 * start the note's first language.
 */
export function paragraphLanguages(text: string, candidates: string[]): Paragraph[] {
  if (!candidates.length) return [];
  const lines = text.split("\n");
  const paragraphs: Paragraph[] = [];
  let at = 0;
  let start = -1;
  let fence: string | null = null;
  let previous = candidates[0];
  const close = (end: number) => {
    if (start < 0) return;
    const body = text.slice(start, end).replace(/\r$/, "");
    const lang = candidates.length === 1 ? candidates[0] : (detect(body, candidates) ?? previous);
    paragraphs.push({ from: start, to: start + body.length, lang });
    previous = lang;
    start = -1;
  };
  const skipTo = frontmatterEnd(lines.map((l) => l.replace(/\r$/, "")));
  lines.forEach((line, i) => {
    const end = at + line.length;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (i <= skipTo) {
      // The frontmatter.
    } else if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && line.trim() === f[1]) fence = null;
    } else if (f) {
      close(at - 1);
      fence = f[1];
    } else if (line.trim() === "") {
      close(at - 1);
    } else if (start < 0) {
      start = at;
    }
    at = end + 1;
  });
  close(text.length);
  return paragraphs;
}

/** The languages the paragraphs are in, the one with the most text first. */
export function detectedLanguages(paragraphs: Paragraph[]): string[] {
  const size = new Map<string, number>();
  for (const p of paragraphs) size.set(p.lang, (size.get(p.lang) ?? 0) + p.to - p.from);
  return [...size].sort((a, b) => b[1] - a[1]).map(([lang]) => lang);
}

/** The person's languages that detection knows: the app's, then the browser's, each once and without its region. */
export function userLanguages(app: string, browser: readonly string[]): string[] {
  const found = [app, ...browser].map((l) => l.split("-")[0].toLowerCase()).filter((l) => DETECTABLE.includes(l));
  return [...new Set(found)];
}
