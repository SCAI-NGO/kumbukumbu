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
} satisfies Messages<typeof en>;
