// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Hinzufügen aus",
    titleOne: "Aus {{source}} hinzufügen",
    into: "Nach {{folder}}",
    source: "Quelle",
  },
  movesNeedConnection: "Braucht eine Verbindung: Die Links darauf werden auf dem Server angepasst.",
} satisfies Messages<typeof en>;
