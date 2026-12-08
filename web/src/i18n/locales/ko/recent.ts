// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "최근 변경",
  vaults: "보관함",
  allVaults: "모든 보관함",
  changes: "변경",
  things: "변경",
  empty: "최근 여기에서 바뀐 내용이 없어요.",
  loading: "불러오는 중…",
  findByFlag: "플래그로 찾기",
  clear: "지우기",
  groups: {
    today: "오늘",
    yesterday: "어제",
    lastWeek: "지난주",
    lastMonth: "지난달",
    older: "이전",
  },
} satisfies Messages<typeof en>;
