// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Tu sesión ha terminado. Vuelve a iniciar sesión.",
  },
} satisfies Messages<typeof en>;
