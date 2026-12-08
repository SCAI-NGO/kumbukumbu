// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/state";

export default {
  session: {
    ended: "세션이 끝났어요. 다시 로그인해 주세요.",
  },
} satisfies Messages<typeof en>;
