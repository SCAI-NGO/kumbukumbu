// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Cronologia · {{vault}}",
  needsConnection: "La cronologia ha bisogno di una connessione. Sarà di nuovo disponibile appena torni online.",
  tabs: {
    changes: "Modifiche",
    activity: "Attività",
    checkpoints: "Punti di ripristino",
    trash: "Cestino",
    access: "Accessi",
    fetchLog: "Registro dei recuperi",
  },
  changes: {
    loading: "Caricamento…",
    things: "modifiche",
    empty: "Qui non è cambiato nulla di recente.",
  },
  trash: {
    files_one: "{{n}} file",
    files_many: "{{n}} file",
    files_other: "{{n}} file",
    removed: "rimosso {{ago}} da {{by}}",
    goneForGood: "eliminato definitivamente {{ago}}",
    restore: "Ripristina",
    deleteOne: "Elimina definitivamente {{name}}…",
    lead_one: "Conservato per {{n}} giorno, poi eliminato definitivamente. Ripristina lo rimette dov’era.",
    lead_many: "Conservato per {{n}} giorni, poi eliminato definitivamente. Ripristina lo rimette dov’era.",
    lead_other: "Conservato per {{n}} giorni, poi eliminato definitivamente. Ripristina lo rimette dov’era.",
    restored: "Ripristinato",
    restoredTo: "<name>{{name}}</name> ripristinato in {{place}}.",
    loading: "Caricamento del cestino…",
    things: "file rimossi",
    empty: "Il cestino è vuoto.",
    emptyButton: "Svuota il cestino…",
    deleteQuestion: "Eliminare definitivamente {{name}}?",
    emptyQuestion: "Svuotare il cestino di {{vault}}?",
    deleteText: "Viene eliminato definitivamente adesso, non alla scadenza del suo tempo nel cestino. Con esso se ne va la sua cronologia. L’operazione non si può annullare.",
    emptyText_one: "{{n}} elemento nel cestino viene eliminato definitivamente adesso, insieme alla sua cronologia. L’operazione non si può annullare.",
    emptyText_many: "Tutti i {{n}} elementi nel cestino vengono eliminati definitivamente adesso, insieme alla loro cronologia. L’operazione non si può annullare.",
    emptyText_other: "Tutti i {{n}} elementi nel cestino vengono eliminati definitivamente adesso, insieme alla loro cronologia. L’operazione non si può annullare.",
    deletePermanently: "Elimina definitivamente",
    emptyAction: "Svuota il cestino",
  },
} satisfies Messages<typeof en>;
