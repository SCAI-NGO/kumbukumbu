// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Добави от",
    titleOne: "Добави от {{source}}",
    into: "В {{folder}}",
    source: "Източник",
  },
  movesNeedConnection: "Изисква връзка: връзките към нея се обновяват на сървъра.",
} satisfies Messages<typeof en>;
