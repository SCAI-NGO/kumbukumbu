// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Ti aspettano",
    discovered: "✦ Scoperto per te",
    forReference: "Per consultazione",
  },
  types: {
    conflict: "Conflitto di sincronizzazione",
    discovery: "Scoperta",
    question: "Domanda",
    warning: "Avviso",
    answer: "Risposta",
    comment: "Commento",
  },
  noTitle: "(senza titolo)",
  rows: {
    conflictMeta: "{{folder}} · copia in conflitto {{date}}",
    openBoth: "Apri entrambe",
    discoveryMeta: "in {{note}} · {{folder}}",
    new: "nuovo",
    open: "aperto",
    askItem: "Chiedi a un agente…",
    mentionsYou: "Ti menziona",
  },
  ask: {
    merge: "Unisci la copia in conflitto {{path}} a {{original}}, poi elimina la copia.",
    answer: "Rispondi alla domanda aperta in {{path}} alla riga {{line}} con la skill answer-questions.",
    title: "Chiedi a un agente",
    lead: "Incolla questo testo nell’agente con cui lavori. Legge e scrive la nota tramite Kumbu².",
    request: "Richiesta",
  },
  page: {
    offline: "I callout hanno bisogno di una connessione. Saranno di nuovo disponibili appena torni online.",
    loading: "Caricamento…",
    title: "Callout",
    things: "callout",
    empty: "Nulla ti aspetta.",
    discoveredHint: "collegamenti che le tue note implicano ma non dicono mai",
    openOnly: "Solo aperti",
    more_one: "{{n}} altro non mostrato.",
    more_many: "Altri {{n}} non mostrati.",
    more_other: "Altri {{n}} non mostrati.",
    near: "Queste righe sembrano un callout ma manca il '>'",
    notCallouts: "Non sono callout",
    nearMeta: "{{note}} · {{folder}} · riga {{line}}",
  },
} satisfies Messages<typeof en>;
