// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Publiées",
  things: "notes publiées",
  lead: "Les notes de vos coffres que toute personne disposant de leur lien peut lire, telles qu’elles étaient lors de leur copie.",
  off: "La publication est désactivée sur ce serveur : les liens n’affichent rien tant qu’elle n’est pas réactivée. Dépublier reste possible.",
  empty: "Les notes que vous publiez apparaissent ici, avec leurs liens.",
  copyFailed: "Le lien n’a pas pu être copié.",
  snapshot: "copie du {{when}}",
  linked_one: "{{n}} note liée",
  linked_many: "{{n}} notes liées",
  linked_other: "{{n}} notes liées",
  by: "par « {{name}} »",
  openNote: "Ouvrir la note",
  openPublic: "Ouvrir la page publique",
  compare: "Comparer avec la copie",
  unpublish: "Dépublier…",
  changed: "Modifiée",
  updateCopy: "Mettre à jour la copie",
  copyLink: "Copier le lien",
  autoOn: "se met à jour automatiquement",
  autoTurnOn: "Mettre à jour automatiquement",
  autoOff: "Ne plus mettre à jour automatiquement",
} satisfies Messages<typeof en>;
