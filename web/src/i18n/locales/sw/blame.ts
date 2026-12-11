// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/blame";

export default {
  title: "Nani aliandika nini",
  needsConnection: "“Nani aliandika nini” kinahitaji muunganisho. Kitarudi utakapounganishwa tena.",
  loading: "Inapakia …",
  empty: "Dokezo hili ni tupu: bado hakuna aliyeandika ndani yake.",
  sections: "Sehemu",
  writers: "Waandishi",
  writersOf: "Waandishi wa {{title}}",
  device: "Kifaa cha Obsidian",
  agent: "wakala",
  legend: {
    firstBy_one: "Sehemu {{n}} ya {{name}}",
    firstBy_other: "Sehemu {{n}} za {{name}}",
    by: "{{n}} za {{name}}",
    firstBefore_one: "Sehemu {{n}} ya kabla ya {{day}}",
    firstBefore_other: "Sehemu {{n}} za kabla ya {{day}}",
    before: "{{n}} za kabla ya {{day}}",
  },
  dropped: "Rekodi ya nani aliandika kila mstari ilianza upya {{when}}, baada ya mabadiliko ya mwandishi zaidi ya {{max}}; mistari ya kabla ya hapo ni ya zamani zaidi.",
  since: "Kumbu² inarekodi nani aliandika kila mstari kuanzia toleo 0.6.0; mistari ya kabla ya {{when}} ni ya zamani kuliko historia ya dokezo inavyohifadhi.",
  before: "Kabla ya {{when}}",
  andOthers: "{{name}} na wengine",
  count: {
    before_one: "Kabla ya {{when}}, mstari {{n}}",
    before_other: "Kabla ya {{when}}, mistari {{n}}",
    by_one: "{{name}}, mstari {{n}}, <when></when>",
    by_other: "{{name}}, mistari {{n}}, <when></when>",
  },
} satisfies Messages<typeof en>;
