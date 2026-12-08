// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² haikuweza kupakia toleo {{version}}. Pakia ukurasa upya, au muulize msimamizi wako.",
    dismiss: "Ondoa",
    label: "Sasisho",
    available: "Kumbu² {{version}} inapatikana",
    update: "Sasisha",
    updatedLabel: "Imesasishwa",
    updated: "Imesasishwa hadi {{version}}",
  },
  installHint: { label: "Sakinisha Kumbu² kama programu", how: "Jinsi gani", notNow: "Si sasa" },
} satisfies Messages<typeof en>;
