// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Ваш сеанс завершено. Увійдіть знову.",
  },
} satisfies Messages<typeof en>;
