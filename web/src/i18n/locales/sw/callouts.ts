// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/callouts";

export default {
  sections: {
    needsYou: "Zinakuhitaji",
    discovered: "✦ Zimegunduliwa kwa ajili yako",
    forReference: "Kwa marejeo",
  },
  types: {
    conflict: "Mgongano wa usawazishaji",
    discovery: "Ugunduzi",
    question: "Swali",
    warning: "Onyo",
    answer: "Jibu",
    comment: "Maoni",
  },
  noTitle: "(hakuna kichwa)",
  rows: {
    conflictMeta: "{{folder}} · nakala ya mgongano {{date}}",
    openBoth: "Fungua zote mbili",
    discoveryMeta: "katika {{note}} · {{folder}}",
    new: "mpya",
    open: "wazi",
    askItem: "Uliza wakala…",
    mentionsYou: "Inakutaja",
  },
  ask: {
    merge: "Unganisha nakala ya mgongano {{path}} ndani ya {{original}}, kisha ufute nakala hiyo.",
    answer: "Jibu swali lililo wazi katika {{path}} kwenye mstari {{line}} kwa kutumia ujuzi wa answer-questions.",
    title: "Uliza wakala",
    lead: "Bandika hili kwa wakala unayefanya kazi naye. Atasoma na kuandika dokezo kupitia Kumbu².",
    request: "Ombi",
  },
  page: {
    offline: "Callouts zinahitaji muunganisho. Zitarudi utakapounganishwa tena.",
    loading: "Inapakia …",
    title: "Callouts",
    things: "callouts",
    empty: "Hakuna kinachokusubiri.",
    discoveredHint: "miunganisho ambayo madokezo yako yanaiashiria lakini hayaitaji kamwe",
    openOnly: "Zilizo wazi tu",
    more_one: "Nyingine {{n}} haijaonyeshwa.",
    more_other: "Nyingine {{n}} hazijaonyeshwa.",
    near: "Mistari hii inaonekana kama callout lakini haina '>'",
    notCallouts: "Si callouts",
    nearMeta: "{{note}} · {{folder}} · mstari {{line}}",
  },
} satisfies Messages<typeof en>;
