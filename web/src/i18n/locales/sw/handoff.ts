// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/handoff";

export default {
  title: "Mkabidhi wakala",
  titleOpen: "Limekabidhiwa wakala",
  titleDone: "Limeshughulikiwa na wakala",
  task: "Wakala afanye nini?",
  hint: "Wakala wako hupata dokezo hili pamoja na kazi yake unapomwomba ashughulikie makabidhiano yako.",
  hintOthers: "Kwa kuwa si kazi yako mwenyewe, wakala wako huiorodhesha kando na hukuuliza kabla ya kuifanya.",
  readOnly: "Unaweza kusoma dokezo hili lakini huwezi kulikabidhi.",
  withdraw: "Batilisha",
  clear: "Safisha",
  hand: "Mkabidhi wakala",
  save: "Hifadhi kazi",
  again: "Kabidhi tena",
  askedBy: "{{who}} alilikabidhi kwa wakala {{when}}.",
  askedByYou: "Ulilikabidhi kwa wakala {{when}}.",
  askedByOthers: "Mtu mwingine katika ghala hili aliweka au alibadilisha kazi hii.",
  askedByUnknown: "Lilikabidhiwa kwa wakala kabla Kumbu² haijaanza kurekodi nani aliandika nini.",
  waiting: "Linamsubiri wakala.",
  doneBy: "{{who}} aliliweka kuwa limekamilika tarehe {{day}}.",
  doneByYou: "Uliliweka kuwa limekamilika tarehe {{day}}.",
  done: "Liliwekwa kuwa limekamilika tarehe {{day}}.",
  voiceSuggestion: "Safisha manukuu haya ya sauti: alama za uakifishaji, sarufi, aya na vichwa; baki na maneno yangu. Pale ambapo kitu hakieleweki, niulize badala ya kubahatisha.",
} satisfies Messages<typeof en>;
