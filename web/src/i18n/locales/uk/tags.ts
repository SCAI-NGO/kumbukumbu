// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Нотатки з тегом #{{tag}}",
  },
  rename: {
    action: "Перейменувати #{{tag}}…",
    button: "Перейменувати тег…",
    title: "Перейменувати #{{tag}}",
    inVault: "У сховищі {{vault}}: кожен #{{tag}} і кожен вкладений у нього тег, у тексті та у frontmatter.",
    newName: "Нова назва",
    invalid: "Тег складається з літер, цифр, _, - і / без пробілів, і не лише з цифр.",
    same: "Він уже так називається; нічого не зміниться.",
    merges: "#{{tag}} уже існує: обидва стануть одним.",
    looking: "Шукаю рядки, які зміняться…",
    none: "Жодна нотатка у {{vault}} не має #{{tag}}.",
    tags_one: "{{count}} тег",
    tags_few: "{{count}} теги",
    tags_many: "{{count}} тегів",
    tags_other: "{{count}} тегу",
    found_one: "{{tags}} у {{count}} нотатці",
    found_few: "{{tags}} у {{count}} нотатках",
    found_many: "{{tags}} у {{count}} нотатках",
    found_other: "{{tags}} у {{count}} нотатки",
    notes: "Змінені рядки",
    lineBecomes: "Рядок {{line}}: «{{before}}» стає «{{after}}»",
    lineGoes: "Рядок {{line}}: «{{before}}» зникає, список уже має цей тег",
    leftOut: "Залишаються як є:",
    reason: {
      structural: "лише ті, хто може керувати сховищем, змінюють його дошку",
      frontmatter: "її frontmatter записує теги так, що їх не можна безпечно змінити; змініть їх вручну",
    },
    submit: "Перейменувати",
    renamed_one: "Перейменовано {{renamed}} у {{count}} нотатці",
    renamed_few: "Перейменовано {{renamed}} у {{count}} нотатках",
    renamed_many: "Перейменовано {{renamed}} у {{count}} нотатках",
    renamed_other: "Перейменовано {{renamed}} у {{count}} нотатки",
    changedSince: "Нічого не перейменовано: {{notes}} змінилися після попереднього перегляду. Ось попередній перегляд знову.",
    expired: "Нічого не перейменовано: попередній перегляд застарів або вже був використаний. Ось попередній перегляд знову.",
    failed: "{{error}} Ось попередній перегляд знову.",
  },
} satisfies Messages<typeof en>;
