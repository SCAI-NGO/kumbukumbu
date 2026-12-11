// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Qui a écrit quoi",
  needsConnection: "« Qui a écrit quoi » a besoin d’une connexion. Cela revient dès que vous êtes en ligne.",
  loading: "Chargement…",
  empty: "Cette note est vide : personne n’y a encore écrit.",
  sections: "Sections",
  writers: "Auteurs",
  writersOf: "Auteurs de {{title}}",
  device: "Appareil Obsidian",
  agent: "agent",
  legend: {
    firstBy_one: "{{n}} section de {{name}}",
    firstBy_many: "{{n}} sections de {{name}}",
    firstBy_other: "{{n}} sections de {{name}}",
    by: "{{n}} de {{name}}",
    firstBefore_one: "{{n}} section d’avant le {{day}}",
    firstBefore_many: "{{n}} sections d’avant le {{day}}",
    firstBefore_other: "{{n}} sections d’avant le {{day}}",
    before: "{{n}} d’avant le {{day}}",
  },
  dropped: "L’enregistrement de qui a écrit chaque ligne a recommencé le {{when}}, après plus de {{max}} changements d’auteur ; les lignes antérieures sont plus anciennes.",
  since: "Kumbu² enregistre qui a écrit chaque ligne depuis la version 0.6.0 ; les lignes d’avant le {{when}} sont plus anciennes que ce que conserve l’historique de la note.",
  before: "Avant le {{when}}",
  andOthers: "{{name}} et d’autres",
  count: {
    before_one: "Avant le {{when}}, {{n}} ligne",
    before_many: "Avant le {{when}}, {{n}} lignes",
    before_other: "Avant le {{when}}, {{n}} lignes",
    by_one: "{{name}}, {{n}} ligne, <when></when>",
    by_many: "{{name}}, {{n}} lignes, <when></when>",
    by_other: "{{name}}, {{n}} lignes, <when></when>",
  },
} satisfies Messages<typeof en>;
