// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Instantánea del {{when}}",
  download: "Descargar como .zip",
  downloadFailed: "No se ha podido descargar el .zip; vuelve a abrir el enlace e inténtalo de nuevo.",
  scripts: "Esta habilidad contiene scripts. Kumbu² nunca los ejecuta; un harness al que le des la habilidad puede hacerlo.",
  add: "Añadir a mis habilidades",
  needsAccount: "Necesita una cuenta en este servidor.",
  files: "Archivos",
  loading: "Cargando…",
  none: "Este enlace no abre una habilidad compartida: el código es incorrecto o la habilidad ya no se comparte.",
  off: "En este servidor no se pueden abrir habilidades compartidas.",
  busy: "Demasiados intentos; espera un minuto y vuelve a intentarlo.",
  failed: "No se ha podido cargar la habilidad; inténtalo más tarde.",
} satisfies Messages<typeof en>;
