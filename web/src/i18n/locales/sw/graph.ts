// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/graph";

export default {
  title: "Grafu",
  close: "Funga grafu",
  options: "Chaguo za grafu",
  depth: "Kina",
  depthOf: "Kina {{depth}}",
  more: "Chaguo",
  list: "Orodha",
  fit: "Tosheleza",
  sizeBy: "Ukubwa kwa",
  sizes: { links: "Viungo", backlinks: "Viungo vya kurudi", length: "Urefu" },
  toggles: { days: "Madokezo ya siku", attachments: "Viambatisho", ghosts: "Vivuli", preview: "Hakikisho", suggestions: "Mapendekezo" },
  needsConnection: "Grafu inahitaji muunganisho. Itarudi utakapounganishwa tena.",
  couldNotDraw: "Haikuweza kuchora grafu.",
  drawing: "Inachora grafu…",
  noLinks: "Bado hakuna viungo",
  neighbours: "Majirani",
  ghostInList: "{{title}}<dim>, bado si dokezo</dim>",
  other: {
    otherVault: "Kidirisha kingine: katika ghala jingine",
    notConnected: "Kidirisha kingine: hakijaunganishwa",
    farther: "Kidirisha kingine: zaidi ya hatua {{n}} mbali",
    steps_one: "Kidirisha kingine: hatua {{n}} mbali",
    steps_other: "Kidirisha kingine: hatua {{n}} mbali",
  },
  similarity: {
    busy: "Ufanano haujapimwa: seva ina shughuli nyingi. Jaribu tena baada ya muda mfupi.",
    preparing: "Ufanano bado haujapimwa: utafutaji wa kimaana unajiandaa",
    notMeasured: "Ufanano haujapimwa",
    notMeasuredBecause: "Ufanano haujapimwa: {{reason}}",
    measured_one: "Ufanano umepimwa kwa {{measured}} kati ya kiungo {{links}}",
    measured_other: "Ufanano umepimwa kwa {{measured}} kati ya viungo {{links}}",
  },
  canvas: {
    graphOf: "Grafu ya {{title}}",
    ghost: "{{title}}, bado si dokezo",
    node_one: "{{title}}, kiungo {{in}} kinachoingia, {{out}} vinavyotoka",
    node_other: "{{title}}, viungo {{in}} vinavyoingia, {{out}} vinavyotoka",
    query_one: "{{title}}, hoja, kiungo {{in}} kinachoingia, {{out}} vinavyotoka",
    query_other: "{{title}}, hoja, viungo {{in}} vinavyoingia, {{out}} vinavyotoka",
    suggested: "Kiungo kinachopendekezwa: {{title}}",
  },
  preview: {
    noNote: "Bado si dokezo",
    changed: "limebadilishwa {{ago}}",
  },
  card: {
    openBeside: "Fungua kando",
  },
  suggestion: {
    hidden: "Imefichwa: haitapendekezwa tena",
    similar: "Yanafanana kimaana, hayajaunganishwa",
    addLink: "Ongeza kiungo",
    notRelated: "Hayahusiani",
  },
} satisfies Messages<typeof en>;
