// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Для цього потрібен ваш пароль, тож нічого не зроблено.",
    unreachable: "Сервер зараз недоступний. Спробуйте за мить.",
    unexpected: "Щось пішло не так. Спробуйте знову.",
    server: "На сервері сталася помилка. Спробуйте ще раз за мить.",
    fault: "На сервері сталася помилка (збій {{fault}}). Спробуйте ще раз; якщо це повториться, повідомте цей номер збою адміністраторові.",
  },
  storage: {
    free: "Очистьте кошик або попросіть більше місця в адміністратора.",
    freeWithArchive: "Очистьте кошик чи архів або попросіть більше місця в адміністратора.",
    full: "Ваше сховище даних заповнене. {{free}}",
    fullOf: "Ваше сховище даних заповнене ({{limit}}). {{free}}",
  },
  writer: {
    you: "Ви",
    device: "Ви в Obsidian ({{device}})",
    agent: "Агент {{writer}}",
    agentOfAnother: "Агент іншого користувача",
    agentOfFormer: "Агент колишнього учасника",
  },
  counts: {
    changed_one: "змінено {{count}}",
    changed_few: "змінено {{count}}",
    changed_many: "змінено {{count}}",
    changed_other: "змінено {{count}}",
    added_one: "додано {{count}}",
    added_few: "додано {{count}}",
    added_many: "додано {{count}}",
    added_other: "додано {{count}}",
    renamed_one: "перейменовано {{count}}",
    renamed_few: "перейменовано {{count}}",
    renamed_many: "перейменовано {{count}}",
    renamed_other: "перейменовано {{count}}",
    deleted_one: "видалено {{count}}",
    deleted_few: "видалено {{count}}",
    deleted_many: "видалено {{count}}",
    deleted_other: "видалено {{count}}",
    restored_one: "відновлено {{count}}",
    restored_few: "відновлено {{count}}",
    restored_many: "відновлено {{count}}",
    restored_other: "відновлено {{count}}",
    folders_one: "{{count}} папка",
    folders_few: "{{count}} папки",
    folders_many: "{{count}} папок",
    folders_other: "{{count}} папки",
  },
  publications: {
    changed: "У сховищі щось змінилося: перегляньте список ще раз.",
  },
  refusal: {
    closing: "{{vault}} доступне лише для читання: його власник видалив свій обліковий запис, і сховище закривається.",
    ownerInactive: "{{vault}} доступне лише для читання, доки обліковий запис його власника деактивовано.",
    readOnly: "Ви можете лише читати {{vault}}.",
    structural: "Змінювати стовпці дошки можуть лише ті, хто має право обслуговувати {{vault}}.",
    protected: "{{name}} лише для читання.",
  },
  protection: {
    readOnly: "Лише читання",
    byYou: "Лише читання, позначено вами",
    byOwner: "Лише читання, позначено власником",
    vaultByYou: "{{vault}} лише для читання, позначено вами",
    vaultByOwner: "{{vault}} лише для читання, позначено власником",
    marked: "Позначено як лише для читання",
    cleared: "Більше не лише для читання",
  },
  owner: {
    gone: "Власник",
  },
  duplicate: {
    tooMany: "Уже існує 99 копій {{name}}; перейменуйте одну й спробуйте знову.",
  },
} satisfies Messages<typeof en>;
