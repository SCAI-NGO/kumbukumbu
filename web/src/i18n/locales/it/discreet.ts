// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Questa nota non esiste (se è stata eliminata, si trova nel cestino).",
  minutes_one: "{{count}} min",
  minutes_many: "{{count}} min",
  minutes_other: "{{count}} min",
  pinHint: "Da 4 a 6 cifre",
  pill: {
    label: "Vault discreti visibili",
    discreet: "Discreto",
    hide: "Nascondi i vault discreti",
  },
  pinDialog: {
    title: "Altri vault",
    pin: "PIN",
    setIn: "Il PIN si imposta in <settings>Impostazioni → Account → Privacy</settings>.",
    hideAfter: "Nascondi di nuovo dopo",
    never: "Mai",
  },
  setPin: {
    title: "Imposta o cambia il PIN",
    currentPassword: "Password attuale",
    newPin: "Nuovo PIN",
    newPinAgain: "Ripeti il nuovo PIN",
    differ: "I due PIN non coincidono.",
    set: "Imposta PIN",
  },
} satisfies Messages<typeof en>;
