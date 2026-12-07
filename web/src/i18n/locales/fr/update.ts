// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² n’a pas pu charger la version {{version}}. Rechargez la page, ou demandez à votre administrateur.",
    dismiss: "Fermer",
    label: "Mise à jour",
    available: "Kumbu² {{version}} est disponible",
    update: "Mettre à jour",
    updatedLabel: "Mis à jour",
    updated: "Mis à jour vers la version {{version}}",
  },
  installHint: { label: "Installer Kumbu² comme app", how: "Comment", notNow: "Pas maintenant" },
} satisfies Messages<typeof en>;
