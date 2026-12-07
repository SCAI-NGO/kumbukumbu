// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Votre session a expiré. Veuillez vous reconnecter.",
  },
} satisfies Messages<typeof en>;
