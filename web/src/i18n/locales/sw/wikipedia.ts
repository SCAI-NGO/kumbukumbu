// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Ongeza makala",
    search: "Tafuta Wikipedia au bandika kiungo",
    languages: "Lugha zako za Wikipedia: {{names}}",
    direct: "Itaongezwa kama ulivyoitoa",
    meanings: "Maana kadhaa: zionyeshe",
    already: "Tayari iko katika <note>{{path}}</note>",
    add_one: "Ongeza makala {{n}}",
    add_other: "Ongeza makala {{n}}",
    added: "Imeongezwa kama <note>{{path}}</note>",
    none: "Hakuna kilichopatikana Wikipedia kwa lugha zako.",
    into: "Ndani ya {{folder}}",
    selected: "Zilizochaguliwa",
    outcomes: "Kilichotokea",
    tooMany: "Zisizozidi {{max}} kwa mara moja.",
  },
  article: {
    label: "Makala ya Wikipedia",
    source: "Wikipedia",
    language: "Lugha inayoonyeshwa",
    asOf: "hadi {{date}}",
    licence: "CC BY-SA",
    newer: "Mpya zaidi kwenye Wikipedia: {{names}}",
    gained: "sasa pia kwa {{names}}",
    update: "Sasisha",
    updated: "Imesasishwa.",
    writeAbout: "Andika kuhusu hili",
    open: "Fungua kwenye Wikipedia",
    notEdited: "Makala za Wikipedia hazihaririwi hapa.",
    attribution: "Kutoka Wikipedia, “{{title}}”, CC BY-SA 4.0 · <site>asili</site>",
    tooMany: "Tayari kuna madokezo 99 kuhusu {{name}}; badilisha jina la moja kisha ujaribu tena.",
  },
  languages: {
    title: "Lugha za Wikipedia",
    lead: "Makala huonyeshwa kwa lugha yako ya kwanza iliyo nayo. Chaguo lako linatumika kwenye kila kifaa.",
    find: "Tafuta lugha",
    chosen: "Lugha zako, kwa mpangilio",
    others: "Lugha zaidi",
    up: "Sogeza {{name}} juu",
    down: "Sogeza {{name}} chini",
    limit: "Chagua lugha 1 hadi {{max}}.",
    position: "{{name}}, {{at}} kati ya {{total}}",
  },
} satisfies Messages<typeof en>;
