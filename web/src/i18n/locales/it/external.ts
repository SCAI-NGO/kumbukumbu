// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Aggiungi da",
    titleOne: "Aggiungi da {{source}}",
    into: "In {{folder}}",
    source: "Fonte",
  },
  movesNeedConnection: "Serve una connessione: i link che vi puntano vengono aggiornati sul server.",
} satisfies Messages<typeof en>;
