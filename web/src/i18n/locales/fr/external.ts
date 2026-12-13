// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Ajouter depuis",
    titleOne: "Ajouter depuis {{source}}",
    into: "Dans {{folder}}",
    source: "Provenance",
  },
  movesNeedConnection: "Nécessite une connexion : les liens vers lui sont mis à jour sur le serveur.",
} satisfies Messages<typeof en>;
