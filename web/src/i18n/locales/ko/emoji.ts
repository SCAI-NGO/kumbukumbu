// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/emoji";

export default {
  search: "이모지 검색",
  recent: "최근 사용",
  loading: "이모지 불러오는 중…",
  empty: "이모지를 찾을 수 없어요",
  skinTone: "피부색",
  remove: "아이콘 삭제",
  vaultIcon: "{{vault}} 아이콘",
  insert: "이모지 넣기",
} satisfies Messages<typeof en>;
