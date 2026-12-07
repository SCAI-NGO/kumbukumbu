// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Grafo",
  close: "Chiudi il grafo",
  options: "Opzioni del grafo",
  depth: "Profondità",
  depthOf: "Profondità {{depth}}",
  more: "Opzioni",
  list: "Elenco",
  fit: "Adatta",
  sizeBy: "Dimensione per",
  sizes: { links: "Link", backlinks: "Backlink", length: "Lunghezza" },
  toggles: { days: "Note del giorno", attachments: "Allegati", ghosts: "Fantasmi", preview: "Anteprima", suggestions: "Suggerimenti" },
  needsConnection: "Il grafo ha bisogno di una connessione. Sarà di nuovo disponibile appena torni online.",
  couldNotDraw: "Non è stato possibile disegnare il grafo.",
  drawing: "Disegno del grafo…",
  noLinks: "Ancora nessun link",
  neighbours: "Vicini",
  ghostInList: "{{title}}<dim>, nota non ancora creata</dim>",
  other: {
    otherVault: "Altro riquadro: in un altro vault",
    notConnected: "Altro riquadro: non collegato",
    farther: "Altro riquadro: a più di {{n}} passi",
    steps_one: "Altro riquadro: a {{n}} passo",
    steps_many: "Altro riquadro: a {{n}} passi",
    steps_other: "Altro riquadro: a {{n}} passi",
  },
  similarity: {
    busy: "Somiglianza non misurata: il server è occupato. Riprova tra poco.",
    preparing: "Somiglianza non ancora misurata: la ricerca semantica si sta preparando",
    notMeasured: "Somiglianza non misurata",
    notMeasuredBecause: "Somiglianza non misurata: {{reason}}",
    measured_one: "Somiglianza misurata per {{measured}} link su {{links}}",
    measured_many: "Somiglianza misurata per {{measured}} link su {{links}}",
    measured_other: "Somiglianza misurata per {{measured}} link su {{links}}",
  },
  canvas: {
    graphOf: "Grafo di {{title}}",
    ghost: "{{title}}, nota non ancora creata",
    node_one: "{{title}}, {{in}} link in entrata, {{out}} in uscita",
    node_many: "{{title}}, {{in}} link in entrata, {{out}} in uscita",
    node_other: "{{title}}, {{in}} link in entrata, {{out}} in uscita",
    query_one: "{{title}}, query, {{in}} link in entrata, {{out}} in uscita",
    query_many: "{{title}}, query, {{in}} link in entrata, {{out}} in uscita",
    query_other: "{{title}}, query, {{in}} link in entrata, {{out}} in uscita",
    suggested: "Link suggerito: {{title}}",
  },
  preview: {
    noNote: "Nota non ancora creata",
    changed: "modificata {{ago}}",
  },
  card: {
    openBeside: "Apri di fianco",
  },
  suggestion: {
    hidden: "Nascosto: non verrà più suggerito",
    similar: "Simile nel significato, non collegato",
    addLink: "Aggiungi link",
    notRelated: "Non correlato",
  },
} satisfies Messages<typeof en>;
