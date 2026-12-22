// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Moi", whatsOn: "Au programme", tasks: "Tâches", published: "Publié", callouts: "Encadrés", proposals: "Modifications d’agents", accessHistory: "Historique des accès", activity: "Activité", jobs: "Tâches de fond" },
  access: {
    noLongerShared: "N’est plus partagé avec vous",
    vaults: "Coffres",
    allVaults: "Tous les coffres",
    titleAll: "Historique des accès",
    title: "Accès",
    things: "événements",
    empty: "Qui rejoint {{vault}}, le quitte ou y change de rôle apparaît ici.",
    emptyAll: "Qui rejoint un coffre partagé, le quitte ou y change de rôle apparaît ici.",
  },
} satisfies Messages<typeof en>;
