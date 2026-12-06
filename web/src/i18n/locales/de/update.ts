// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² konnte Version {{version}} nicht laden. Lade die Seite neu oder frag deinen Admin.",
    dismiss: "Ausblenden",
    label: "Update",
    available: "Kumbu² {{version}} ist verfügbar",
    update: "Aktualisieren",
    updatedLabel: "Aktualisiert",
    updated: "Aktualisiert auf {{version}}",
  },
  installHint: { label: "Kumbu² als App installieren", how: "Wie?", notNow: "Jetzt nicht" },
} satisfies Messages<typeof en>;
