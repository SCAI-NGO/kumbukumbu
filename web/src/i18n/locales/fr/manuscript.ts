// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Manuscrit",
  print: "Imprimer ou enregistrer en PDF…",
  word: "Exporter en Word…",
  loading: "Lecture des notes…",
  noFolder: "Ce dossier n’existe plus.",
  tooMany: "Ce dossier contient {{count}} notes, plus que les {{most}} qu’un manuscrit compile. Compilez un dossier plus petit, ou nommez les chapitres dans une liste compile:.",
  listTooLong: "Un manuscrit compile au plus {{most}} notes : le reste de la liste compile: est laissé de côté.",
  orderTree: "Dans l’ordre de l’arborescence. Une note ici avec une liste compile: dans ses propriétés fixe l’ordre à la place.",
  orderListed: "Dans l’ordre de la liste compile: de ce dossier.",
  missing: "Introuvable dans ce dossier : {{names}}",
  empty: "Il n’y a aucune note à compiler ici.",
} satisfies Messages<typeof en>;
