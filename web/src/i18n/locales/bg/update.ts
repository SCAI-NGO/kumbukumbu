// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² не успя да зареди версия {{version}}. Презаредете страницата или се обърнете към администратора.",
    dismiss: "Скриване",
    label: "Актуализация",
    available: "Kumbu² {{version}} е налична",
    update: "Актуализиране",
    updatedLabel: "Актуализирано",
    updated: "Актуализирано до {{version}}",
  },
  installHint: { label: "Инсталирайте Kumbu² като приложение", how: "Как", notNow: "Не сега" },
} satisfies Messages<typeof en>;
