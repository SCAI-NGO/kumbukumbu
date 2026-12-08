// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Note con il tag #{{tag}}",
  },
  rename: {
    action: "Rinomina #{{tag}}…",
    button: "Rinomina tag…",
    title: "Rinomina #{{tag}}",
    inVault: "Nel vault {{vault}}: ogni #{{tag}} e ogni tag annidato sotto di esso, nel testo e nel frontmatter.",
    newName: "Nuovo nome",
    invalid: "Un tag è fatto di lettere, cifre, _, - e / senza spazi, e non solo di cifre.",
    same: "Si chiama già così; non cambierebbe nulla.",
    merges: "#{{tag}} esiste già: i due diventano uno.",
    looking: "Cerco le righe che cambiano…",
    none: "Nessuna nota in {{vault}} porta #{{tag}}.",
    tags_one: "{{count}} tag",
    tags_many: "{{count}} tag",
    tags_other: "{{count}} tag",
    found_one: "{{tags}} in {{count}} nota",
    found_many: "{{tags}} in {{count}} note",
    found_other: "{{tags}} in {{count}} note",
    notes: "Righe cambiate",
    lineBecomes: "Riga {{line}}: «{{before}}» diventa «{{after}}»",
    lineGoes: "Riga {{line}}: «{{before}}» viene tolta, l’elenco ha già il tag",
    leftOut: "Restano come sono:",
    reason: {
      structural: "solo chi può gestire il vault cambia la sua bacheca",
      frontmatter: "il suo frontmatter scrive i tag in un modo che non si può cambiare in sicurezza; cambiali a mano",
    },
    submit: "Rinomina",
    renamed_one: "Rinominati {{renamed}} in {{count}} nota",
    renamed_many: "Rinominati {{renamed}} in {{count}} note",
    renamed_other: "Rinominati {{renamed}} in {{count}} note",
    changedSince: "Non è stato rinominato nulla: {{notes}} sono cambiate dopo l’anteprima. Ecco di nuovo l’anteprima.",
    expired: "Non è stato rinominato nulla: l’anteprima era scaduta o era già stata usata. Ecco di nuovo l’anteprima.",
    failed: "{{error}} Ecco di nuovo l’anteprima.",
  },
} satisfies Messages<typeof en>;
