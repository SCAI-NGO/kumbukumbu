// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Graph",
  close: "Graph schließen",
  options: "Graph-Optionen",
  depth: "Tiefe",
  depthOf: "Tiefe {{depth}}",
  more: "Optionen",
  list: "Liste",
  fit: "Einpassen",
  sizeBy: "Größe nach",
  sizes: { links: "Links", backlinks: "Rückverweise", length: "Länge" },
  toggles: { days: "Tagesnotizen", attachments: "Anhänge", ghosts: "Geister", preview: "Vorschau", suggestions: "Vorschläge" },
  needsConnection: "Der Graph braucht eine Verbindung. Sobald du wieder online bist, ist er zurück.",
  couldNotDraw: "Der Graph ließ sich nicht zeichnen.",
  drawing: "Graph wird gezeichnet …",
  noLinks: "Noch keine Links",
  neighbours: "Nachbarn",
  ghostInList: "{{title}}<dim>, noch keine Notiz</dim>",
  other: {
    otherVault: "Anderer Bereich: in einem anderen Vault",
    notConnected: "Anderer Bereich: nicht verbunden",
    farther: "Anderer Bereich: mehr als {{n}} Schritte entfernt",
    steps_one: "Anderer Bereich: {{n}} Schritt entfernt",
    steps_other: "Anderer Bereich: {{n}} Schritte entfernt",
  },
  similarity: {
    busy: "Ähnlichkeit nicht gemessen: Der Server ist ausgelastet. Versuch es gleich noch einmal.",
    preparing: "Ähnlichkeit noch nicht gemessen: Die semantische Suche wird vorbereitet",
    notMeasured: "Ähnlichkeit nicht gemessen",
    notMeasuredBecause: "Ähnlichkeit nicht gemessen: {{reason}}",
    measured_one: "Ähnlichkeit gemessen für {{measured}} von {{links}} Link",
    measured_other: "Ähnlichkeit gemessen für {{measured}} von {{links}} Links",
  },
  canvas: {
    graphOf: "Graph von {{title}}",
    ghost: "{{title}}, noch keine Notiz",
    node_one: "{{title}}, {{in}} eingehender Link, {{out}} ausgehend",
    node_other: "{{title}}, {{in}} eingehende Links, {{out}} ausgehend",
    query_one: "{{title}}, Abfrage, {{in}} eingehender Link, {{out}} ausgehend",
    query_other: "{{title}}, Abfrage, {{in}} eingehende Links, {{out}} ausgehend",
    suggested: "Vorgeschlagener Link: {{title}}",
  },
  preview: {
    noNote: "Noch keine Notiz",
    changed: "geändert {{ago}}",
  },
  card: {
    openBeside: "Daneben öffnen",
  },
  suggestion: {
    hidden: "Ausgeblendet: wird nicht mehr vorgeschlagen",
    similar: "Ähnliche Bedeutung, nicht verlinkt",
    addLink: "Link hinzufügen",
    notRelated: "Kein Bezug",
  },
} satisfies Messages<typeof en>;
