// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "外部から追加",
    titleOne: "{{source}} から追加",
    into: "追加先: {{folder}}",
    source: "追加元",
  },
  movesNeedConnection: "接続が必要です：この記事へのリンクはサーバーで更新されます。",
} satisfies Messages<typeof en>;
