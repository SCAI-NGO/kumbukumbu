// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Notizen mit dem Tag #{{tag}}",
  },
  rename: {
    action: "#{{tag}} umbenennen …",
    button: "Tag umbenennen …",
    title: "#{{tag}} umbenennen",
    inVault: "Im Vault {{vault}}: jedes #{{tag}} und jeder darunter verschachtelte Tag, im Text und in den Frontmatter.",
    newName: "Neuer Name",
    invalid: "Ein Tag besteht aus Buchstaben, Ziffern, _, - und / ohne Leerzeichen, und nicht nur aus Ziffern.",
    same: "So heißt der Tag schon; es würde sich nichts ändern.",
    merges: "#{{tag}} gibt es schon: Die beiden werden eins.",
    looking: "Suche die Zeilen, die sich ändern …",
    none: "Keine Notiz in {{vault}} trägt #{{tag}}.",
    tags_one: "{{count}} Tag",
    tags_other: "{{count}} Tags",
    found_one: "{{tags}} in {{count}} Notiz",
    found_other: "{{tags}} in {{count}} Notizen",
    notes: "Geänderte Zeilen",
    lineBecomes: "Zeile {{line}}: „{{before}}“ wird zu „{{after}}“",
    lineGoes: "Zeile {{line}}: „{{before}}“ entfällt, die Liste hat den Tag schon",
    leftOut: "Bleiben, wie sie sind:",
    reason: {
      structural: "nur wer den Vault verwalten darf, ändert sein Board",
      frontmatter: "ihre Frontmatter schreibt die Tags so, dass sie sich nicht sicher ändern lassen; bitte von Hand ändern",
    },
    submit: "Umbenennen",
    renamed_one: "{{renamed}} umbenannt in {{count}} Notiz",
    renamed_other: "{{renamed}} umbenannt in {{count}} Notizen",
    changedSince: "Nichts wurde umbenannt: Seit der Vorschau gab es Änderungen in {{notes}}. Hier ist die Vorschau erneut.",
    expired: "Nichts wurde umbenannt: Die Vorschau war abgelaufen oder schon verwendet. Hier ist die Vorschau erneut.",
    failed: "{{error}} Hier ist die Vorschau erneut.",
  },
} satisfies Messages<typeof en>;
