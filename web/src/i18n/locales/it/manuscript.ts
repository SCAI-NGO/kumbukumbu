// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Manoscritto",
  print: "Stampa o salva come PDF…",
  word: "Esporta come Word…",
  loading: "Lettura delle note…",
  noFolder: "Questa cartella non esiste più.",
  tooMany: "Questa cartella contiene {{count}} note, più delle {{most}} che un manoscritto compila. Compila una cartella più piccola, o elenca i capitoli in una lista compile:.",
  listTooLong: "Un manoscritto compila al massimo {{most}} note: il resto dell’elenco compile: viene tralasciato.",
  orderTree: "Nell’ordine dell’albero. Una nota qui con una lista compile: nelle sue proprietà stabilisce invece l’ordine.",
  orderListed: "Nell’ordine della lista compile: di questa cartella.",
  missing: "Non trovato in questa cartella: {{names}}",
  empty: "Qui non ci sono note da compilare.",
} satisfies Messages<typeof en>;
