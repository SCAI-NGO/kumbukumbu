// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "나", whatsOn: "일정", tasks: "할 일", published: "게시됨", callouts: "콜아웃", proposals: "에이전트 변경", accessHistory: "접근 기록", activity: "활동", jobs: "백그라운드 작업" },
  access: {
    noLongerShared: "더 이상 공유되지 않음",
    vaults: "보관함",
    allVaults: "모든 보관함",
    titleAll: "접근 기록",
    title: "접근",
    things: "이벤트",
    empty: "{{vault}}에 누가 들어오고 나가거나 역할이 바뀌면 여기에 표시돼요.",
    emptyAll: "공유 보관함에 누가 들어오고 나가거나 역할이 바뀌면 여기에 표시돼요.",
  },
} satisfies Messages<typeof en>;
