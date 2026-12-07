// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "セッションが終了しました。もう一度サインインしてください。",
  },
} satisfies Messages<typeof en>;
