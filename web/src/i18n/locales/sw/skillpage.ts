// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Picha ya hali ya {{when}}",
  download: "Pakua kama .zip",
  downloadFailed: ".zip haikuweza kupakuliwa; fungua kiungo tena kisha ujaribu upya.",
  scripts: "Ujuzi huu una hati (scripts). Kumbu² haiziendeshi kamwe; mfumo utakaoupa ujuzi huu unaweza kuziendesha.",
  add: "Ongeza kwenye ujuzi wangu",
  needsAccount: "Inahitaji akaunti kwenye seva hii.",
  files: "Faili",
  loading: "Inapakia …",
  none: "Kiungo hiki hakifungui ujuzi ulioshirikiwa: msimbo si sahihi, au ujuzi haushirikiwi tena.",
  off: "Ujuzi ulioshirikiwa hauwezi kufunguliwa kwenye seva hii.",
  busy: "Majaribio mengi mno; subiri dakika moja kisha ujaribu tena.",
  failed: "Ujuzi haukuweza kupakiwa; jaribu tena baadaye.",
} satisfies Messages<typeof en>;
