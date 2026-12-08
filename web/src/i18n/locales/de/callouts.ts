// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Braucht dich",
    discovered: "✦ Für dich entdeckt",
    forReference: "Zum Nachschlagen",
  },
  types: {
    conflict: "Sync-Konflikt",
    discovery: "Entdeckung",
    question: "Frage",
    warning: "Warnung",
    answer: "Antwort",
    comment: "Kommentar",
  },
  noTitle: "(ohne Titel)",
  rows: {
    conflictMeta: "{{folder}} · Konfliktkopie vom {{date}}",
    openBoth: "Beide öffnen",
    discoveryMeta: "in {{note}} · {{folder}}",
    new: "neu",
    open: "offen",
    askItem: "Einen Agenten fragen…",
    mentionsYou: "Erwähnt dich",
  },
  ask: {
    merge: "Führe die Konfliktkopie {{path}} in {{original}} zusammen und lösche dann die Kopie.",
    answer: "Beantworte die offene Frage in {{path}} in Zeile {{line}} mit dem Skill answer-questions.",
    title: "Einen Agenten fragen",
    lead: "Füge das bei dem Agenten ein, mit dem du arbeitest. Er liest und schreibt die Notiz über Kumbu².",
    request: "Anfrage",
  },
  page: {
    offline: "Callouts brauchen eine Verbindung. Sie sind wieder da, sobald du es bist.",
    loading: "Wird geladen …",
    title: "Callouts",
    things: "Callouts",
    empty: "Nichts wartet auf dich.",
    discoveredHint: "Zusammenhänge, die deine Notizen nahelegen, aber nie aussprechen",
    openOnly: "Nur offene",
    more_one: "{{n}} weiterer nicht angezeigt.",
    more_other: "{{n}} weitere nicht angezeigt.",
    near: "Diese Zeilen sehen wie ein Callout aus, aber ihnen fehlt das „>“",
    notCallouts: "Keine Callouts",
    nearMeta: "{{note}} · {{folder}} · Zeile {{line}}",
  },
} satisfies Messages<typeof en>;
