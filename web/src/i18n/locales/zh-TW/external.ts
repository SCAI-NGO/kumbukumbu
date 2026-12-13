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
  movesNeedConnection: "需要連線：連到它的連結會在伺服器上更新。",
} satisfies Messages<typeof en>;
