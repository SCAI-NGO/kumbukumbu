// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "#{{tag}} のタグが付いたノート",
  },
} satisfies Messages<typeof en>;
