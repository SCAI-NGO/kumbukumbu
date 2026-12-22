// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Io", whatsOn: "In programma", tasks: "Attività", published: "Pubblicate", callouts: "Callout", proposals: "Modifiche degli agenti", accessHistory: "Cronologia degli accessi", activity: "Attività", jobs: "Attività in background" },
  access: {
    noLongerShared: "Non più condiviso con te",
    vaults: "Vault",
    allVaults: "Tutti i vault",
    titleAll: "Cronologia degli accessi",
    title: "Accessi",
    things: "eventi",
    empty: "Qui compare chi entra, esce o cambia ruolo in {{vault}}.",
    emptyAll: "Qui compare chi entra, esce o cambia ruolo in un vault condiviso.",
  },
} satisfies Messages<typeof en>;
