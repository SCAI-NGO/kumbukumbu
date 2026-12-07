// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Marca",
  none: "Sin marca",
  label: {
    red: "Roja",
    green: "Verde",
    blue: "Azul",
    purple: "Morada",
    yellow: "Amarilla",
    white: "Blanca",
    done: "Hecho",
    important: "Importante",
  },
  name: {
    red: "Marca roja",
    green: "Marca verde",
    blue: "Marca azul",
    purple: "Marca morada",
    yellow: "Marca amarilla",
    white: "Marca blanca",
    done: "Hecho",
    important: "Importante",
  },
  chips: {
    label: "Buscar por marca",
    any: "Cualquier marca",
  },
  line: {
    change: "Cambiar la marca",
  },
  menu: {
    inText: "Esta marca está escrita en el texto de la nota ({{tag}}); cámbiala allí.",
    readOnly: "Solo puedes leer esta nota.",
  },
  tick: {
    question: "¿Marcarla también como hecha en el calendario?",
    justFlag: "Solo la marca",
    markDone: "Marcar como hecha",
  },
  written: {
    label: "Marca cambiada",
    removed: "Marca quitada",
    ticked: "Marcada",
    tickedAndDone: "Marcada y hecha",
    important: "Marcada como importante",
    flagged: "Marca {{flag}} puesta",
  },
} satisfies Messages<typeof en>;
