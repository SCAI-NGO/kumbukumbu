// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "운영자 정보",
  privacy: "개인정보 처리방침",
  label: "법적 고지",
  title: "운영자 정보 및 개인정보 처리방침",
  none: "이 서버에는 운영자 정보나 개인정보 처리방침이 없어요.",
  back: "Kumbu²로 돌아가기",
  noBanner: "쿠키 배너가 없어요. Kumbu²는 작동에 꼭 필요한 것만 저장하고, 분석이나 추적은 하지 않아요.",
} satisfies Messages<typeof en>;
