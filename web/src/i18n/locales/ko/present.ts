// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "프레젠테이션",
  nothing: "이 노트에는 발표할 내용이 없어요.",
  previous: "이전 슬라이드",
  next: "다음 슬라이드",
  end: "프레젠테이션 종료",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
