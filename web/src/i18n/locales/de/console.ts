// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Konsole",
  needsConnection: "Die Konsole braucht eine Verbindung. Sobald du wieder online bist, ist sie zurück.",
  welcome: "Kumbu²-Konsole, keine Bash, nur lesend. Gib help für die Befehle ein, help <command> für Details.",
  output: "Ausgabe der Konsole",
  suggestions: "Vorschläge",
  commandLine: "Befehlszeile",
  command: "Befehl",
  imageFrom: "Bild von {{command}}",
  error: "Fehler:",
  hiddenAgain: "(eine Notiz, die wieder verborgen ist)",
  loading: "Wird geladen …",
  scheme: "Farbschema der Konsole",
  schemeIs: "Farbschema der Konsole: {{scheme}}",
  schemes: { plain: "Schlicht", green: "Grün", amber: "Bernstein" },
} satisfies Messages<typeof en>;
