// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Pestañas abiertas",
  close: "Cerrar {{title}}",
  place: "Pestañas",
  next: "Pestaña siguiente",
  previous: "Pestaña anterior",
  closeTab: "Cerrar pestaña",
  closeOthers: "Cerrar las demás pestañas",
  closedGone: "«{{title}}» se ha eliminado y su pestaña se ha cerrado.",
  closedGoneMany: "Pestañas cerradas: sus notas se han eliminado.",
} satisfies Messages<typeof en>;
