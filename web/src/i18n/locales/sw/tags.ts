// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Madokezo yenye lebo #{{tag}}",
  },
  rename: {
    action: "Badilisha jina la #{{tag}}…",
    button: "Badilisha jina la lebo…",
    title: "Badilisha jina la #{{tag}}",
    inVault: "Katika ghala {{vault}}: kila #{{tag}} na kila lebo iliyo chini yake, ndani ya maandishi na ndani ya frontmatter.",
    newName: "Jina jipya",
    invalid: "Lebo ni herufi, tarakimu, _, - na / bila nafasi, na isiwe tarakimu tu.",
    same: "Hilo tayari ndilo jina lake; hakuna kitakachobadilika.",
    merges: "#{{tag}} ipo tayari: hizo mbili zitakuwa moja.",
    looking: "Inatafuta mistari itakayobadilika …",
    none: "Hakuna dokezo katika {{vault}} lenye #{{tag}}.",
    tags_one: "lebo {{count}}",
    tags_other: "lebo {{count}}",
    found_one: "{{tags}} katika dokezo {{count}}",
    found_other: "{{tags}} katika madokezo {{count}}",
    notes: "Mistari iliyobadilika",
    lineBecomes: "Mstari {{line}}: “{{before}}” unakuwa “{{after}}”",
    lineGoes: "Mstari {{line}}: “{{before}}” unaondolewa, orodha tayari ina lebo hiyo",
    leftOut: "Zimeachwa kama zilivyo:",
    reason: {
      structural: "ni wale tu wanaoruhusiwa kutunza ghala wanaoweza kubadilisha ubao wake",
      frontmatter: "frontmatter yake inaandika lebo kwa namna isiyoweza kubadilishwa kwa usalama; zibadilishe kwa mkono",
    },
    submit: "Badilisha jina",
    renamed_one: "Zimebadilishwa jina {{renamed}} katika dokezo {{count}}",
    renamed_other: "Zimebadilishwa jina {{renamed}} katika madokezo {{count}}",
    changedSince: "Hakuna kilichobadilishwa jina: {{notes}} yamebadilika tangu hakikisho. Hili hapa hakikisho tena.",
    expired: "Hakuna kilichobadilishwa jina: muda wa hakikisho ulikuwa umeisha, au lilikuwa limeshatumika. Hili hapa hakikisho tena.",
    failed: "{{error}} Hili hapa hakikisho tena.",
  },
} satisfies Messages<typeof en>;
