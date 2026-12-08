// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/editor";

export default {
  code: {
    label: "{{label}} (Ctrl+M을 누르면 Tab 키로 포커스가 이동해요)",
  },
} satisfies Messages<typeof en>;
