// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Consola",
  needsConnection: "La consola necesita conexión. Vuelve en cuanto vuelvas tú.",
  welcome: "Consola de Kumbu², no es un bash y es de solo lectura. Escribe help para ver los comandos, help <command> para los detalles.",
  output: "Salida de la consola",
  suggestions: "Sugerencias",
  commandLine: "Línea de comandos",
  command: "Comando",
  imageFrom: "Imagen de {{command}}",
  error: "Error:",
  hiddenAgain: "(una nota que vuelve a estar oculta)",
  loading: "Cargando…",
  scheme: "Esquema de la consola",
  schemeIs: "Esquema de la consola: {{scheme}}",
  schemes: { plain: "Sencillo", green: "Verde", amber: "Ámbar" },
} satisfies Messages<typeof en>;
