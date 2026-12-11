// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Mit Kumbu² geteilt",
  goesTo: "Geteiltes landet in",
  note: "Notiz",
  inbox: "Inbox",
  choose: "Andere Notiz wählen…",
  newNote: "Neue Notiz…",
  back: "Zurück",
  name: "Name",
  folder: "Ordner",
  topLevel: "{{vault}} (oberste Ebene)",
  useName: "Diesen Namen verwenden",
  exists: "Es gibt schon eine Notiz namens {{name}}.",
  badName: "Dieser Name geht nicht: Er darf nicht leer sein, nicht mit einem Punkt beginnen, kein / \\ : * ? \" < > | und keine unsichtbaren Zeichen enthalten, kein von Windows reservierter Name sein (etwa CON) und nicht länger als 255 Byte sein.",
  empty: "Hier gibt es keine Notizen.",
  gone: "Diese Notiz gibt es nicht mehr.",
  saveTo: "In {{vault}} › {{note}} speichern",
  retry: "Erneut versuchen",
  discard: "Verwerfen",
  saved: "Gespeichert in {{vault}} › {{name}}",
  open: "Öffnen",
  nothing: "Nichts wartet aufs Speichern. Teile Text, einen Link oder eine Datei aus einer anderen App mit Kumbu²: auf Android und in Chrome oder Edge am Computer, sobald Kumbu² als App installiert ist.",
  noVault: "Es gibt keinen Vault, in den du schreiben darfst, um das zu speichern.",
  full: "Das Geteilte wurde nicht aufbewahrt: Auf diesem Gerät können höchstens {{count}} geteilte Elemente und insgesamt {{size}} warten. Speichere oder verwirf, was wartet, und teile es dann noch einmal.",
} satisfies Messages<typeof en>;
