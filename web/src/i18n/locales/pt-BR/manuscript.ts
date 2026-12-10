// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Manuscrito",
  print: "Imprimir ou salvar como PDF…",
  word: "Exportar como Word…",
  loading: "Lendo as notas…",
  noFolder: "Esta pasta não existe mais.",
  tooMany: "Esta pasta tem {{count}} notas, mais do que as {{most}} que um manuscrito compila. Compile uma pasta menor ou liste os capítulos em uma lista compile:.",
  listTooLong: "Um manuscrito reúne no máximo {{most}} notas: o resto da lista compile: fica de fora.",
  orderTree: "Na ordem da árvore. Uma nota daqui com uma lista compile: nas propriedades define a ordem.",
  orderListed: "Na ordem da lista compile: desta pasta.",
  missing: "Não encontrado nesta pasta: {{names}}",
  empty: "Não há notas para compilar aqui.",
} satisfies Messages<typeof en>;
