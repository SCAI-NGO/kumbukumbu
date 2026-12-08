// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "게시됨",
  things: "게시된 노트",
  lead: "링크만 있으면 누구나 읽을 수 있는 내 보관함의 노트예요. 사본을 만든 시점의 내용으로 보여요.",
  off: "이 서버에서는 게시 기능이 꺼져 있어서, 다시 켜질 때까지 링크로 아무것도 읽을 수 없어요. 게시 취소는 계속할 수 있어요.",
  empty: "게시한 노트가 링크와 함께 여기에 표시돼요.",
  copyFailed: "링크를 복사하지 못했어요.",
  snapshot: "스냅샷 {{when}}",
  linked_one: "링크된 노트 {{n}}개",
  linked_other: "링크된 노트 {{n}}개",
  by: "게시자 ‘{{name}}’",
  openNote: "노트 열기",
  openPublic: "공개 페이지 열기",
  compare: "사본과 비교",
  unpublish: "게시 취소…",
  changed: "변경됨",
  updateCopy: "사본 업데이트",
  copyLink: "링크 복사",
  autoOn: "자동으로 업데이트됨",
  autoTurnOn: "자동으로 업데이트",
  autoOff: "자동 업데이트 중지",
} satisfies Messages<typeof en>;
