// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Ongeza kutoka",
    titleOne: "Ongeza kutoka {{source}}",
    into: "Ndani ya {{folder}}",
    source: "Chanzo",
  },
  zotero: {
    search: "Tafuta katika maktaba yako ya Zotero, au bandika kiungo, ufunguo au DOI",
    library: "Maktaba",
    myLibrary: "Maktaba yangu",
    collection: "Mkusanyiko",
    allItems: "Vipengee vyote",
    annotated: "Vyenye maelezo tu",
    pdf: "PDF",
    noPdf: "Hakuna PDF",
    annotations_one: "Maelezo {{n}}",
    annotations_other: "Maelezo {{n}}",
    direct: "Itaongezwa kama ulivyoitoa",
    already: "Tayari iko katika <note>{{path}}</note>",
    joins: "Tayari iko katika <note>{{path}}</note> ({{name}} aliiongeza): maelezo yako yanaungana nayo",
    joinsUnnamed: "Tayari iko katika <note>{{path}}</note>: maelezo yako yanaungana nayo",
    private_one: "Maelezo {{n}} kati ya yako yamewekwa lebo ya faragha katika Zotero: yanabaki nje ya ghala hili linaloshirikiwa.",
    private_other: "Maelezo {{n}} kati ya yako yamewekwa lebo ya faragha katika Zotero: yanabaki nje ya ghala hili linaloshirikiwa.",
    connect: "Unganisha kwanza maktaba yako ya Zotero: <settings>Mipangilio › Zotero</settings>. Unaweza kusoma kila kipengee cha Zotero katika ghala hili bila hiyo.",
    none: "Hakuna kinacholingana katika maktaba hii.",
    selected: "Zilizochaguliwa",
    add: "Ongeza vipengee",
    addN_one: "Ongeza kipengee {{n}}",
    addN_other: "Ongeza vipengee {{n}}",
    added: "Imeongezwa kama <note>{{path}}</note>",
    outcomes: "Kilichotokea",
    tooMany: "Zisizozidi {{max}} kwa mara moja.",
  },
  movesNeedConnection: "Inahitaji muunganisho: viungo vinavyoelekea kwake husasishwa kwenye seva.",
} satisfies Messages<typeof en>;
