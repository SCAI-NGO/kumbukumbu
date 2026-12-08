// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Historia · {{vault}}",
  needsConnection: "Historia inahitaji muunganisho. Itarudi utakapounganishwa tena.",
  tabs: {
    changes: "Mabadiliko",
    activity: "Shughuli",
    checkpoints: "Vituo vya ukaguzi",
    trash: "Tupio",
    access: "Ufikiaji",
    fetchLog: "Rekodi ya upakuaji",
  },
  changes: {
    loading: "Inapakia …",
    things: "mabadiliko",
    empty: "Hakuna kilichobadilika hapa hivi karibuni.",
  },
  trash: {
    files_one: "faili {{n}}",
    files_other: "faili {{n}}",
    removed: "iliondolewa {{ago}} na {{by}}",
    goneForGood: "itafutwa kabisa {{ago}}",
    restore: "Rejesha",
    deleteOne: "Futa {{name}} kabisa…",
    lead_one: "Inahifadhiwa kwa siku {{n}}, kisha inafutwa kabisa. Kurejesha kunairudisha mahali ilipokuwa.",
    lead_other: "Inahifadhiwa kwa siku {{n}}, kisha inafutwa kabisa. Kurejesha kunairudisha mahali ilipokuwa.",
    restored: "Imerejeshwa",
    restoredTo: "<name>{{name}}</name> imerejeshwa kwenye {{place}}.",
    loading: "Inapakia tupio …",
    things: "faili zilizoondolewa",
    empty: "Tupio ni tupu.",
    emptyButton: "Safisha tupio…",
    deleteQuestion: "Ufute {{name}} kabisa?",
    emptyQuestion: "Usafishe tupio la {{vault}}?",
    deleteText: "Inafutwa kabisa sasa, si muda wake kwenye tupio utakapoisha. Historia yake inaondoka pamoja nayo. Hili haliwezi kutenduliwa.",
    emptyText_one: "Kipengee {{n}} kilicho kwenye tupio kinafutwa kabisa sasa, pamoja na historia yake. Hili haliwezi kutenduliwa.",
    emptyText_other: "Vipengee vyote {{n}} vilivyo kwenye tupio vinafutwa kabisa sasa, pamoja na historia zake. Hili haliwezi kutenduliwa.",
    deletePermanently: "Futa kabisa",
    emptyAction: "Safisha tupio",
  },
} satisfies Messages<typeof en>;
