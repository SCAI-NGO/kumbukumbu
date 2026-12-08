// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Onglets ouverts",
  close: "Fermer {{title}}",
  place: "Onglets",
  next: "Onglet suivant",
  previous: "Onglet précédent",
  closeTab: "Fermer l’onglet",
  closeOthers: "Fermer les autres onglets",
  closedGone: "« {{title}} » a été supprimée, son onglet est fermé.",
  closedGoneMany: "Onglets fermés : leurs notes ont été supprimées.",
} satisfies Messages<typeof en>;
