// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Ich", whatsOn: "Was ansteht", tasks: "Aufgaben", published: "Veröffentlicht", callouts: "Callouts", proposals: "Agenten-Änderungen", accessHistory: "Zugriffsverlauf", activity: "Aktivität", jobs: "Hintergrund-Jobs" },
  access: {
    noLongerShared: "Nicht mehr mit dir geteilt",
    vaults: "Vaults",
    allVaults: "Alle Vaults",
    titleAll: "Zugriffsverlauf",
    title: "Zugriff",
    things: "Ereignisse",
    empty: "Wer {{vault}} beitritt, ihn verlässt oder die Rolle wechselt, erscheint hier.",
    emptyAll: "Wer einem geteilten Vault beitritt, ihn verlässt oder die Rolle wechselt, erscheint hier.",
  },
} satisfies Messages<typeof en>;
