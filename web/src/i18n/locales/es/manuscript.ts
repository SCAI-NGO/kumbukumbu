// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Manuscrito",
  print: "Imprimir o guardar como PDF…",
  word: "Exportar como Word…",
  loading: "Leyendo las notas…",
  noFolder: "Esta carpeta ya no existe.",
  tooMany: "Esta carpeta contiene {{count}} notas, más de las {{most}} que compila un manuscrito. Compila una carpeta más pequeña o nombra los capítulos en una lista compile:.",
  listTooLong: "Un manuscrito reúne como máximo {{most}} notas: el resto de la lista compile: se omite.",
  orderTree: "En el orden del árbol. Una nota de aquí con una lista compile: en sus propiedades fija el orden en su lugar.",
  orderListed: "En el orden de la lista compile: de esta carpeta.",
  missing: "No encontrado en esta carpeta: {{names}}",
  empty: "Aquí no hay notas que compilar.",
} satisfies Messages<typeof en>;
