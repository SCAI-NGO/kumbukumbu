// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/editor";

export default {
  code: {
    label: "{{label}} (Ctrl+M hace que Tab mueva el foco)",
  },
} satisfies Messages<typeof en>;
