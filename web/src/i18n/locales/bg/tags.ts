// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Бележки с етикет #{{tag}}",
  },
  rename: {
    action: "Преименуване на #{{tag}}…",
    button: "Преименуване на етикет…",
    title: "Преименуване на #{{tag}}",
    inVault: "В хранилището {{vault}}: всеки #{{tag}} и всеки етикет, вложен под него, в текста и във frontmatter.",
    newName: "Ново име",
    invalid: "Етикетът е от букви, цифри, _, - и / без интервали, и не само от цифри.",
    same: "Вече се казва така; нищо няма да се промени.",
    merges: "#{{tag}} вече съществува: двата стават един.",
    looking: "Търсят се редовете, които се променят…",
    none: "Никоя бележка в {{vault}} няма #{{tag}}.",
    tags_one: "{{count}} етикет",
    tags_other: "{{count}} етикета",
    found_one: "{{tags}} в {{count}} бележка",
    found_other: "{{tags}} в {{count}} бележки",
    notes: "Променени редове",
    lineBecomes: "Ред {{line}}: „{{before}}“ става „{{after}}“",
    lineGoes: "Ред {{line}}: „{{before}}“ отпада, списъкът вече има етикета",
    leftOut: "Остават както са:",
    reason: {
      structural: "само тези, които могат да поддържат хранилището, променят таблото му",
      frontmatter: "нейният frontmatter записва етикетите по начин, който не може да се промени безопасно; променете ги ръчно",
    },
    submit: "Преименуване",
    renamed_one: "Преименувани {{renamed}} в {{count}} бележка",
    renamed_other: "Преименувани {{renamed}} в {{count}} бележки",
    changedSince: "Нищо не беше преименувано: {{notes}} се промениха след прегледа. Ето прегледа отново.",
    expired: "Нищо не беше преименувано: прегледът беше изтекъл или вече използван. Ето прегледа отново.",
    failed: "{{error}} Ето прегледа отново.",
  },
} satisfies Messages<typeof en>;
