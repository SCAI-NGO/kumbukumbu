// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Historial · {{vault}}",
  needsConnection: "El historial necesita conexión. Vuelve en cuanto vuelvas tú.",
  tabs: {
    changes: "Cambios",
    activity: "Actividad",
    checkpoints: "Puntos de control",
    trash: "Papelera",
    access: "Accesos",
    fetchLog: "Registro de peticiones",
  },
  changes: {
    loading: "Cargando…",
    things: "cambios",
    empty: "Aquí no ha cambiado nada últimamente.",
  },
  trash: {
    files_one: "{{n}} archivo",
    files_many: "{{n}} archivos",
    files_other: "{{n}} archivos",
    removed: "eliminado {{ago}} por {{by}}",
    goneForGood: "eliminado definitivamente {{ago}}",
    restore: "Restaurar",
    deleteOne: "Eliminar {{name}} definitivamente…",
    lead_one: "Se guarda durante {{n}} día y luego desaparece para siempre. Restaurar lo devuelve a donde estaba.",
    lead_many: "Se guarda durante {{n}} días y luego desaparece para siempre. Restaurar lo devuelve a donde estaba.",
    lead_other: "Se guarda durante {{n}} días y luego desaparece para siempre. Restaurar lo devuelve a donde estaba.",
    restored: "Restaurado",
    restoredTo: "<name>{{name}}</name> restaurado en {{place}}.",
    loading: "Cargando la papelera…",
    things: "archivos eliminados",
    empty: "La papelera está vacía.",
    emptyButton: "Vaciar papelera…",
    deleteQuestion: "¿Eliminar {{name}} definitivamente?",
    emptyQuestion: "¿Vaciar la papelera de {{vault}}?",
    deleteText: "Desaparece para siempre ahora, no cuando termine su tiempo en la papelera. Su historial se va con él. No se puede deshacer.",
    emptyText_one: "{{n}} entrada de la papelera desaparece para siempre ahora, y su historial con ella. No se puede deshacer.",
    emptyText_many: "Las {{n}} entradas de la papelera desaparecen para siempre ahora, y su historial con ellas. No se puede deshacer.",
    emptyText_other: "Las {{n}} entradas de la papelera desaparecen para siempre ahora, y su historial con ellas. No se puede deshacer.",
    deletePermanently: "Eliminar definitivamente",
    emptyAction: "Vaciar papelera",
  },
} satisfies Messages<typeof en>;
