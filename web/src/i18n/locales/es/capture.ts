// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Compartido con Kumbu²",
  goesTo: "Lo compartido va a",
  save: "Guardar en {{vault}}",
  retry: "Reintentar",
  discard: "Descartar",
  saved: "Guardado en {{vault}} › {{name}}",
  open: "Abrir",
  nothing: "No hay nada pendiente de guardar. Comparte texto, un enlace o un archivo con Kumbu² desde otra app: en Android, y en Chrome o Edge en un ordenador, una vez instalado Kumbu² como app.",
  noVault: "No hay ninguna bóveda en la que puedas escribir para guardar esto.",
} satisfies Messages<typeof en>;
