// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Console",
  needsConnection: "La console ha bisogno di una connessione. Sarà di nuovo disponibile appena torni online.",
  welcome: "Console di Kumbu², non una bash, e di sola lettura. Digita help per i comandi, help <command> per i dettagli.",
  output: "Output della console",
  suggestions: "Suggerimenti",
  commandLine: "Riga di comando",
  command: "Comando",
  imageFrom: "Immagine da {{command}}",
  error: "Errore:",
  hiddenAgain: "(una nota di nuovo nascosta)",
  loading: "Caricamento…",
  scheme: "Schema della console",
  schemeIs: "Schema della console: {{scheme}}",
  schemes: { plain: "Semplice", green: "Verde", amber: "Ambra" },
} satisfies Messages<typeof en>;
