// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Стежити за змінами",
  title: "Під наглядом",
  changes_one: "{{n}} зміна",
  changes_few: "{{n}} зміни",
  changes_many: "{{n}} змін",
  changes_other: "{{n}} зміни",
  none: "Нічого нового відтоді, як ви дивилися востаннє",
  markAllSeen: "Позначити все як переглянуте",
  gone: "Видалено, тож більше не відстежується",
  notes: "Змінені нотатки в {{folder}}",
} satisfies Messages<typeof en>;
