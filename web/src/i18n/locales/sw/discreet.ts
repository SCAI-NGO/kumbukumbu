// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Hakuna dokezo kama hilo (kama liliondolewa, liko kwenye tupio).",
  minutes_one: "dak {{count}}",
  minutes_other: "dak {{count}}",
  pinHint: "Tarakimu 4 hadi 6",
  pill: {
    label: "Maghala ya siri yanaonyeshwa",
    discreet: "Siri",
    hide: "Ficha maghala ya siri",
  },
  pinDialog: {
    title: "Maghala zaidi",
    pin: "PIN",
    setIn: "PIN huwekwa katika <settings>Mipangilio → Akaunti → Faragha</settings>.",
    hideAfter: "Ficha tena baada ya",
    never: "Kamwe",
  },
  setPin: {
    title: "Weka au badilisha PIN",
    currentPassword: "Nenosiri la sasa",
    newPin: "PIN mpya",
    newPinAgain: "PIN mpya tena",
    differ: "PIN hizo mbili hazilingani.",
    set: "Weka PIN",
  },
} satisfies Messages<typeof en>;
