// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "從來源新增",
    titleOne: "從 {{source}} 新增",
    into: "新增至 {{folder}}",
    source: "來源",
  },
} satisfies Messages<typeof en>;
