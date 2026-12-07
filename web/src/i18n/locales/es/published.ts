// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Publicadas",
  things: "notas publicadas",
  lead: "Las notas de tus bóvedas que cualquiera con su enlace puede leer, tal como estaban al hacer su copia.",
  off: "La publicación está desactivada en este servidor, así que los enlaces no muestran nada hasta que se vuelva a activar. Despublicar sigue funcionando.",
  empty: "Aquí aparecen las notas que publicas, con sus enlaces.",
  copyFailed: "No se ha podido copiar el enlace.",
  snapshot: "instantánea {{when}}",
  linked_one: "{{n}} nota enlazada",
  linked_many: "{{n}} notas enlazadas",
  linked_other: "{{n}} notas enlazadas",
  by: "por «{{name}}»",
  openNote: "Abrir nota",
  openPublic: "Abrir página pública",
  compare: "Comparar con la copia",
  unpublish: "Despublicar…",
  changed: "Modificada",
  updateCopy: "Actualizar copia",
  copyLink: "Copiar enlace",
  autoOn: "se actualiza automáticamente",
  autoTurnOn: "Actualizar automáticamente",
  autoOff: "Dejar de actualizar automáticamente",
} satisfies Messages<typeof en>;
