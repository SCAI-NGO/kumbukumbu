// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "Cette note n’existe pas (si elle a été supprimée, elle est dans la corbeille).",
  minutes_one: "{{count}} min",
  minutes_many: "{{count}} min",
  minutes_other: "{{count}} min",
  pinHint: "4 à 6 chiffres",
  pill: {
    label: "Coffres discrets affichés",
    discreet: "Discrets",
    hide: "Masquer les coffres discrets",
  },
  pinDialog: {
    title: "Plus de coffres",
    pin: "Code PIN",
    setIn: "Le code PIN se définit dans <settings>Réglages → Compte → Confidentialité</settings>.",
    hideAfter: "Masquer à nouveau après",
    never: "Jamais",
  },
  setPin: {
    title: "Définir ou modifier le code PIN",
    currentPassword: "Mot de passe actuel",
    newPin: "Nouveau code PIN",
    newPinAgain: "Confirmer le nouveau code PIN",
    differ: "Les deux codes PIN sont différents.",
    set: "Définir le code PIN",
  },
} satisfies Messages<typeof en>;
