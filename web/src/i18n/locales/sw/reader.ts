// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Picha ya hali ya {{when}}",
  loading: "Inapakia …",
  off: "Madokezo yaliyochapishwa hayawezi kusomwa kwenye seva hii.",
  busy: "Majaribio mengi mno; subiri dakika moja kisha ujaribu tena.",
  failed: "Dokezo halikuweza kupakiwa; jaribu tena baadaye.",
  copyFailed: "Haikuweza kunakili. Chagua maandishi na uyanakili kwa mkono.",
  contents: "Yaliyomo",
  copyMarkdown: "Nakili kama Markdown",
  aiLink: {
    label: "Kiungo kwa ajili ya AI yako",
    valid: "Ni halali hadi {{time}}. Yeyote mwenye kiungo hiki anaweza kusoma dokezo hili hadi wakati huo: ni kwa ajili ya AI kukipakua, si cha kubandika kwenye gumzo.",
    none: "Kiungo hakikuweza kutengenezwa: fungua kiungo cha dokezo tena.",
    failed: "Kiungo hakikuweza kutengenezwa; jaribu tena baadaye.",
  },
  form: {
    label: "Soma dokezo lililochapishwa",
    enterCode: "Weka msimbo uliopewa",
    wrong: "Msimbo huu haufungui dokezo lililochapishwa.",
    read: "Soma",
  },
  password: {
    label: "Nenosiri la dokezo hili",
    enter: "Dokezo hili linahitaji nenosiri. Weka lile ulilopewa.",
    wrong: "Nenosiri hili halifungui dokezo.",
  },
  diagram: {
    tooLarge: "Mchoro huu ni mkubwa mno kuchorwa hapa.",
    draw: "Chora mchoro",
    drawing: "Inachora mchoro …",
    failed: "Mchoro huu hauwezi kuchorwa: {{reason}}",
    unavailable: "Michoro haiwezi kuchorwa kwa sasa.",
    notShown: "picha haikuweza kuonyeshwa.",
    hideSource: "Ficha chanzo",
    showSource: "Onyesha chanzo",
    fit: "Tosheleza",
    fullSize: "Ukubwa kamili",
    alt: "Mchoro",
    altOfType: "Mchoro ({{type}})",
  },
} satisfies Messages<typeof en>;
