// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Такої нотатки немає (якщо її видалили, вона в кошику).",
  minutes_one: "{{count}} хв",
  minutes_few: "{{count}} хв",
  minutes_many: "{{count}} хв",
  minutes_other: "{{count}} хв",
  pinHint: "Від 4 до 6 цифр",
  pill: {
    label: "Показано приховані сховища",
    discreet: "Приховане",
    hide: "Сховати приховані сховища",
  },
  pinDialog: {
    title: "Більше сховищ",
    pin: "PIN-код",
    setIn: "PIN-код задається в розділі <settings>Налаштування → Обліковий запис → Приватність</settings>.",
    hideAfter: "Знову сховати через",
    never: "Ніколи",
  },
  setPin: {
    title: "Задати або змінити PIN-код",
    currentPassword: "Поточний пароль",
    newPin: "Новий PIN-код",
    newPinAgain: "Новий PIN-код ще раз",
    differ: "PIN-коди не збігаються.",
    set: "Задати PIN-код",
  },
} satisfies Messages<typeof en>;
