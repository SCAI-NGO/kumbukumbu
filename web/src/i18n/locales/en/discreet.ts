// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  noSuchNote: "There is no such note (if it was removed, it is in the trash).",
  minutes_one: "{{count}} min",
  minutes_other: "{{count}} min",
  pinHint: "4 to 6 digits",
  pill: {
    label: "Discreet vaults shown",
    discreet: "Discreet",
    hide: "Hide discreet vaults",
  },
  pinDialog: {
    title: "More vaults",
    pin: "PIN",
    setIn: "The PIN is set in <settings>Settings → Account → Privacy</settings>.",
    hideAfter: "Hide again after",
    never: "Never",
  },
  setPin: {
    title: "Set or change PIN",
    currentPassword: "Current password",
    newPin: "New PIN",
    newPinAgain: "New PIN again",
    differ: "The two PINs differ.",
    set: "Set PIN",
  },
} as const;
