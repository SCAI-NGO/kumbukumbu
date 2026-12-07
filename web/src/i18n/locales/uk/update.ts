// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² не вдалося завантажити версію {{version}}. Перезавантажте сторінку або зверніться до адміністратора.",
    dismiss: "Закрити",
    label: "Оновлення",
    available: "Доступна версія Kumbu² {{version}}",
    update: "Оновити",
    updatedLabel: "Оновлено",
    updated: "Оновлено до {{version}}",
  },
  installHint: { label: "Установити Kumbu² як застосунок", how: "Як саме", notNow: "Не зараз" },
} satisfies Messages<typeof en>;
