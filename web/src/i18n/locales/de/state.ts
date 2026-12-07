// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.",
  },
} satisfies Messages<typeof en>;
