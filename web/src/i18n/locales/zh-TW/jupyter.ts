// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jupyter";

export default {
  openAsNote: "以筆記開啟",
  opening: "正在開啟…",
  hint: "這是 Jupyter 筆記本。在旁邊以筆記開啟，就能在這裡閱讀和執行；筆記本本身會維持原樣。",
  notJson: "這個檔案不是 Kumbu² 能讀取的筆記本。",
  notNotebook: "這個檔案不是 Jupyter 筆記本。",
  version: "這個筆記本的格式比 nbformat 4 舊。請先在 Jupyter 中開啟並儲存。",
  tooLarge: "這個筆記本太大，無法放進筆記：一則筆記最多只能容納 1 MiB 的文字。",
} satisfies Messages<typeof en>;
