// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Няма такава бележка (ако е била премахната, тя е в кошчето).",
  minutes_one: "{{count}} мин",
  minutes_other: "{{count}} мин",
  pinHint: "От 4 до 6 цифри",
  pill: {
    label: "Показани са дискретни хранилища",
    discreet: "Дискретни",
    hide: "Скриване на дискретните хранилища",
  },
  pinDialog: {
    title: "Още хранилища",
    pin: "PIN",
    setIn: "PIN кодът се задава в <settings>Настройки → Акаунт → Поверителност</settings>.",
    hideAfter: "Повторно скриване след",
    never: "Никога",
  },
  setPin: {
    title: "Задаване или смяна на PIN",
    currentPassword: "Текуща парола",
    newPin: "Нов PIN",
    newPinAgain: "Нов PIN отново",
    differ: "Двата PIN кода се различават.",
    set: "Задаване на PIN",
  },
} satisfies Messages<typeof en>;
