// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Drapeau",
  none: "Aucun drapeau",
  label: {
    red: "Rouge",
    green: "Vert",
    blue: "Bleu",
    purple: "Violet",
    yellow: "Jaune",
    white: "Blanc",
    done: "Terminé",
    important: "Important",
  },
  name: {
    red: "Drapeau rouge",
    green: "Drapeau vert",
    blue: "Drapeau bleu",
    purple: "Drapeau violet",
    yellow: "Drapeau jaune",
    white: "Drapeau blanc",
    done: "Terminé",
    important: "Important",
  },
  chips: {
    label: "Trouver par drapeau",
    any: "Tout drapeau",
  },
  line: {
    change: "Changer le drapeau",
  },
  menu: {
    inText: "Ce drapeau est écrit dans le texte de la note ({{tag}}) ; modifiez-le là.",
    readOnly: "Vous pouvez seulement lire cette note.",
  },
  tick: {
    question: "Le marquer aussi comme terminé dans le calendrier ?",
    justFlag: "Juste le drapeau",
    markDone: "Marquer comme terminé",
  },
  written: {
    label: "Drapeau modifié",
    removed: "Drapeau retiré",
    ticked: "Coché",
    tickedAndDone: "Coché et marqué comme terminé",
    important: "Marqué comme important",
    flagged: "Drapeau posé : {{flag}}",
  },
} satisfies Messages<typeof en>;
