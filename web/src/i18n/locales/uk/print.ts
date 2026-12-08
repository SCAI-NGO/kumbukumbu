// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Створюємо документ Word…",
    failed: "Не вдалося створити документ Word. Спробуйте ще раз або надрукуйте нотатку як PDF.",
  },
} satisfies Messages<typeof en>;
