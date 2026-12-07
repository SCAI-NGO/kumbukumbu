// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Verlauf · {{vault}}",
  needsConnection: "Der Verlauf braucht eine Verbindung. Sobald du wieder online bist, ist er zurück.",
  tabs: {
    changes: "Änderungen",
    activity: "Aktivität",
    checkpoints: "Checkpoints",
    trash: "Papierkorb",
    access: "Zugriffe",
    fetchLog: "Abrufprotokoll",
  },
  changes: {
    loading: "Wird geladen …",
    things: "Änderungen",
    empty: "Hier hat sich in letzter Zeit nichts geändert.",
  },
  trash: {
    files_one: "{{n}} Datei",
    files_other: "{{n}} Dateien",
    removed: "entfernt {{ago}} von {{by}}",
    goneForGood: "endgültig weg {{ago}}",
    restore: "Wiederherstellen",
    deleteOne: "{{name}} endgültig löschen…",
    lead_one: "Wird {{n}} Tag aufbewahrt, dann ist es endgültig weg. Wiederherstellen legt es dorthin zurück, wo es war.",
    lead_other: "Wird {{n}} Tage aufbewahrt, dann ist es endgültig weg. Wiederherstellen legt es dorthin zurück, wo es war.",
    restored: "Wiederhergestellt",
    restoredTo: "<name>{{name}}</name> wiederhergestellt in {{place}}.",
    loading: "Papierkorb wird geladen …",
    things: "entfernte Dateien",
    empty: "Der Papierkorb ist leer.",
    emptyButton: "Papierkorb leeren…",
    deleteQuestion: "{{name}} endgültig löschen?",
    emptyQuestion: "Papierkorb von {{vault}} leeren?",
    deleteText: "Es ist jetzt endgültig weg, nicht erst, wenn seine Zeit im Papierkorb abläuft. Sein Verlauf verschwindet mit. Das lässt sich nicht rückgängig machen.",
    emptyText_one: "{{n}} Eintrag im Papierkorb ist jetzt endgültig weg, und sein Verlauf mit ihm. Das lässt sich nicht rückgängig machen.",
    emptyText_other: "Alle {{n}} Einträge im Papierkorb sind jetzt endgültig weg, und ihr Verlauf mit ihnen. Das lässt sich nicht rückgängig machen.",
    deletePermanently: "Endgültig löschen",
    emptyAction: "Papierkorb leeren",
  },
} satisfies Messages<typeof en>;
