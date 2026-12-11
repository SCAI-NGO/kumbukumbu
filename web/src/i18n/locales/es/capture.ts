// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Compartido con Kumbu²",
  goesTo: "Lo compartido va a",
  note: "Nota",
  inbox: "Inbox",
  choose: "Elegir otra nota…",
  newNote: "Nueva nota…",
  back: "Atrás",
  name: "Nombre",
  folder: "Carpeta",
  topLevel: "{{vault}} (nivel superior)",
  useName: "Usar este nombre",
  exists: "Ya hay una nota llamada {{name}}.",
  badName: "Un nombre no puede estar vacío ni contener /.",
  empty: "Aquí no hay notas.",
  saveTo: "Guardar en {{vault}} › {{note}}",
  retry: "Reintentar",
  discard: "Descartar",
  saved: "Guardado en {{vault}} › {{name}}",
  open: "Abrir",
  nothing: "No hay nada pendiente de guardar. Comparte texto, un enlace o un archivo con Kumbu² desde otra app: en Android, y en Chrome o Edge en un ordenador, una vez instalado Kumbu² como app.",
  noVault: "No hay ninguna bóveda en la que puedas escribir para guardar esto.",
  full: "Eso no se guardó: en este dispositivo pueden esperar como máximo {{count}} elementos compartidos y {{size}} en total. Guarda o descarta lo pendiente y vuelve a compartirlo.",
} satisfies Messages<typeof en>;
