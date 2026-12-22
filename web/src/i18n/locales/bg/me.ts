// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Аз", whatsOn: "Предстоящо", tasks: "Задачи", published: "Публикувани", callouts: "Акценти", proposals: "Промени от агенти", accessHistory: "История на достъпа", activity: "Активност", jobs: "Фонови задачи" },
  access: {
    noLongerShared: "Вече не се споделя с Вас",
    vaults: "Хранилища",
    allVaults: "Всички хранилища",
    titleAll: "История на достъпа",
    title: "Достъп",
    things: "събития",
    empty: "Тук се показва кой се присъединява, напуска или сменя ролята си в {{vault}}.",
    emptyAll: "Тук се показва кой се присъединява, напуска или сменя ролята си в споделено хранилище.",
  },
} satisfies Messages<typeof en>;
