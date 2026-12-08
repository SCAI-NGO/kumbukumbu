// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/discreet";

export default {
  noSuchNote: "그런 노트가 없어요. 삭제했다면 휴지통에 있어요.",
  minutes_one: "{{count}}분",
  minutes_other: "{{count}}분",
  pinHint: "숫자 4~6자리",
  pill: {
    label: "숨김 보관함 표시 중",
    discreet: "숨김",
    hide: "숨김 보관함 감추기",
  },
  pinDialog: {
    title: "보관함 더 보기",
    pin: "PIN",
    setIn: "PIN은 <settings>설정 → 계정 → 개인정보</settings>에서 정해요.",
    hideAfter: "다시 숨기기까지",
    never: "숨기지 않음",
  },
  setPin: {
    title: "PIN 설정 또는 변경",
    currentPassword: "현재 비밀번호",
    newPin: "새 PIN",
    newPinAgain: "새 PIN 확인",
    differ: "두 PIN이 서로 달라요.",
    set: "PIN 설정",
  },
} satisfies Messages<typeof en>;
