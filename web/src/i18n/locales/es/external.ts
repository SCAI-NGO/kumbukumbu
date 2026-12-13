// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Añadir desde",
    titleOne: "Añadir desde {{source}}",
    into: "En {{folder}}",
    source: "Fuente",
  },
  movesNeedConnection: "Necesita conexión: los enlaces a él se actualizan en el servidor.",
} satisfies Messages<typeof en>;
