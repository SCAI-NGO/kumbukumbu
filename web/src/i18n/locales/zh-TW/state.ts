// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "你的工作階段已結束，請重新登入。",
  },
} satisfies Messages<typeof en>;
