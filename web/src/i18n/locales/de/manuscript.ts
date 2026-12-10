// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Manuskript",
  print: "Drucken oder als PDF speichern…",
  word: "Als Word exportieren…",
  loading: "Die Notizen werden gelesen…",
  noFolder: "Diesen Ordner gibt es nicht mehr.",
  tooMany: "Dieser Ordner enthält {{count}} Notizen, mehr als die {{most}}, die ein Manuskript zusammenstellt. Stell einen kleineren Ordner zusammen oder nenne die Kapitel in einer compile:-Liste.",
  listTooLong: "Ein Manuskript stellt höchstens {{most}} Notizen zusammen: Der Rest der compile:-Liste bleibt weg.",
  orderTree: "In der Reihenfolge des Baums. Eine Notiz hier mit einer compile:-Liste in ihren Eigenschaften legt die Reihenfolge stattdessen fest.",
  orderListed: "In der Reihenfolge der compile:-Liste dieses Ordners.",
  missing: "In diesem Ordner nicht gefunden: {{names}}",
  empty: "Hier gibt es keine Notizen zum Zusammenstellen.",
} satisfies Messages<typeof en>;
