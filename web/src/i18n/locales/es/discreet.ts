// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "No existe esa nota (si se eliminó, está en la papelera).",
  minutes_one: "{{count}} min",
  minutes_many: "{{count}} min",
  minutes_other: "{{count}} min",
  pinHint: "De 4 a 6 dígitos",
  pill: {
    label: "Bóvedas discretas visibles",
    discreet: "Discreto",
    hide: "Ocultar bóvedas discretas",
  },
  pinDialog: {
    title: "Más bóvedas",
    pin: "PIN",
    setIn: "El PIN se configura en <settings>Ajustes → Cuenta → Privacidad</settings>.",
    hideAfter: "Volver a ocultar tras",
    never: "Nunca",
  },
  setPin: {
    title: "Configurar o cambiar el PIN",
    currentPassword: "Contraseña actual",
    newPin: "PIN nuevo",
    newPinAgain: "Repite el PIN nuevo",
    differ: "Los dos PIN no coinciden.",
    set: "Configurar PIN",
  },
} satisfies Messages<typeof en>;
