// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Sua sessão terminou. Entre de novo.",
  },
} satisfies Messages<typeof en>;
