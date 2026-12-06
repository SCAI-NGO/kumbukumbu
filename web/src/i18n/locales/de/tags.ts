// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Notizen mit dem Tag #{{tag}}",
  },
} satisfies Messages<typeof en>;
