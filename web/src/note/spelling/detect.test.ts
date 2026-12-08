// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { detectedLanguages, paragraphLanguages, userLanguages } from "./detect";

const langs = (text: string, candidates: string[]) => paragraphLanguages(text, candidates).map((p) => [text.slice(p.from, p.to), p.lang]);

describe("each paragraph's language, among the person's", () => {
  it("tells English from German by their function words", () => {
    const text = "The keeper winds the clockwork in the tower.\n\nDer Wärter zieht die Uhr im Turm auf, und das jeden Tag.";
    expect(langs(text, ["en", "de"])).toEqual([
      ["The keeper winds the clockwork in the tower.", "en"],
      ["Der Wärter zieht die Uhr im Turm auf, und das jeden Tag.", "de"],
    ]);
  });

  it("tells the Romance languages apart", () => {
    const text = [
      "Le gardien remonte l'horloge de la tour et il ne dort pas.",
      "El guardián da cuerda al reloj de la torre y no duerme por la noche.",
      "Il guardiano carica l'orologio della torre e non dorme per niente.",
    ].join("\n\n");
    expect(langs(text, ["fr", "es", "it"]).map(([, l]) => l)).toEqual(["fr", "es", "it"]);
  });

  it("tells Ukrainian from Bulgarian, and finds Japanese by its script", () => {
    const text = ["Сторож заводить годинник на вежі, і він не спить, бо це його робота.", "Пазачът навива часовника на кулата и не спи, защото това е неговата работа.", "番人は塔の時計を巻きます。"].join("\n\n");
    expect(langs(text, ["uk", "bg", "ja"]).map(([, l]) => l)).toEqual(["uk", "bg", "ja"]);
  });

  it("tells Portuguese from Spanish, and finds Korean and Chinese by their scripts", () => {
    const text = [
      "O guardião dá corda no relógio da torre e não dorme, porque esse é o seu trabalho.",
      "El guardián da cuerda al reloj de la torre y no duerme, porque ese es su trabajo.",
      "파수꾼은 탑의 시계 태엽을 감아요.",
      "守衛每天替塔上的時鐘上發條。",
      "番人は塔の時計を巻きます。",
    ].join("\n\n");
    expect(langs(text, ["pt", "es", "ko", "zh", "ja"]).map(([, l]) => l)).toEqual(["pt", "es", "ko", "zh", "ja"]);
  });

  it("tells Swahili from English", () => {
    const text = "The keeper winds the clock in the tower.\n\nMlinzi anajaza saa ya mnara kila siku, na hiyo ni kazi yake.";
    expect(langs(text, ["en", "sw"]).map(([, l]) => l)).toEqual(["en", "sw"]);
  });

  it("detects only among the person's languages", () => {
    expect(langs("Der Wärter zieht die Uhr auf, und das jeden Tag.", ["en", "fr"]).map(([, l]) => l)).not.toContain("de");
  });

  it("takes the previous paragraph's language where two score too close, and the note's first one at the start", () => {
    const text = "Der Wärter zieht die Uhr im Turm auf, und das jeden Tag.\n\nOK.\n\nIn Ordnung";
    expect(langs(text, ["en", "de"]).map(([, l]) => l)).toEqual(["de", "de", "de"]);
    expect(langs("Hamburg 2026", ["de", "en"])[0][1]).toBe("de");
  });

  it("gives every paragraph the one language there is, without detecting", () => {
    expect(langs("The keeper winds the clockwork.\n\nDer Wärter zieht die Uhr auf.", ["pt"]).map(([, l]) => l)).toEqual(["pt", "pt"]);
  });

  it("leaves out the frontmatter and fenced code", () => {
    const text = "---\ntitle: The tower\n---\nThe keeper winds the clockwork in the tower.\n\n```\nder die das und\n```\n";
    expect(langs(text, ["en", "de"])).toEqual([["The keeper winds the clockwork in the tower.", "en"]]);
  });

  it("lists the languages found, the one with the most text first", () => {
    const text = "Der Wärter zieht die Uhr im Turm auf, und das jeden Tag, auch am Sonntag.\n\nThe keeper winds the clock.";
    expect(detectedLanguages(paragraphLanguages(text, ["en", "de"]))).toEqual(["de", "en"]);
  });
});

describe("the person's languages", () => {
  it("are the app's language and the browser's, where detection knows them, each once", () => {
    expect(userLanguages("de", ["de-AT", "en-GB", "nl-NL", "pt-BR", "en"])).toEqual(["de", "en", "pt"]);
    expect(userLanguages("en", ["nl"])).toEqual(["en"]);
  });
});
