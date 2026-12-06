// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Diese Notiz gibt es nicht (wurde sie entfernt, liegt sie im Papierkorb).",
  minutes_one: "{{count}} Min.",
  minutes_other: "{{count}} Min.",
  pinHint: "4 bis 6 Ziffern",
  pill: {
    label: "Diskrete Vaults sichtbar",
    discreet: "Diskret",
    hide: "Diskrete Vaults ausblenden",
  },
  pinDialog: {
    title: "Weitere Vaults",
    pin: "PIN",
    setIn: "Die PIN legst du unter <settings>Einstellungen → Konto → Datenschutz</settings> fest.",
    hideAfter: "Wieder ausblenden nach",
    never: "Nie",
  },
  setPin: {
    title: "PIN festlegen oder ändern",
    currentPassword: "Aktuelles Passwort",
    newPin: "Neue PIN",
    newPinAgain: "Neue PIN wiederholen",
    differ: "Die beiden PINs stimmen nicht überein.",
    set: "PIN festlegen",
  },
} satisfies Messages<typeof en>;
