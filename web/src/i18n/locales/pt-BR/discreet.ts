// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Essa nota não existe (se foi removida, está na lixeira).",
  minutes_one: "{{count}} min",
  minutes_many: "{{count}} min",
  minutes_other: "{{count}} min",
  pinHint: "De 4 a 6 dígitos",
  pill: {
    label: "Cofres discretos visíveis",
    discreet: "Discreto",
    hide: "Ocultar cofres discretos",
  },
  pinDialog: {
    title: "Mais cofres",
    pin: "PIN",
    setIn: "O PIN é definido em <settings>Configurações → Conta → Privacidade</settings>.",
    hideAfter: "Ocultar de novo depois de",
    never: "Nunca",
  },
  setPin: {
    title: "Definir ou alterar PIN",
    currentPassword: "Senha atual",
    newPin: "Novo PIN",
    newPinAgain: "Repita o novo PIN",
    differ: "Os dois PINs não são iguais.",
    set: "Definir PIN",
  },
} satisfies Messages<typeof en>;
