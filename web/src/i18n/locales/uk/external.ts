// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Додати з",
    titleOne: "Додати з {{source}}",
    into: "До {{folder}}",
    source: "Джерело",
  },
  movesNeedConnection: "Потрібне з’єднання: посилання на неї оновлюються на сервері.",
} satisfies Messages<typeof en>;
