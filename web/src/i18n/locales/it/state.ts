// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "La tua sessione è scaduta. Accedi di nuovo.",
  },
} satisfies Messages<typeof en>;
