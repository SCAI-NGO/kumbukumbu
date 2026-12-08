// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Seguir los cambios",
  title: "Seguidos",
  changes_one: "{{n}} cambio",
  changes_many: "{{n}} cambios",
  changes_other: "{{n}} cambios",
  none: "Nada nuevo desde la última vez que miraste",
  markAllSeen: "Marcar todo como visto",
  gone: "Eliminado, así que ya no se sigue",
  notes: "Notas cambiadas en {{folder}}",
} satisfies Messages<typeof en>;
