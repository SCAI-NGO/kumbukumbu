// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Сесията Ви приключи. Моля, влезте отново.",
  },
} satisfies Messages<typeof en>;
