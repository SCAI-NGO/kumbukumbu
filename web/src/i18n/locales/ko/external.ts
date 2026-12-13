// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "외부에서 추가",
    titleOne: "{{source}}에서 추가",
    into: "추가 위치: {{folder}}",
    source: "출처",
  },
  movesNeedConnection: "연결 필요: 이 문서로 향하는 링크는 서버에서 업데이트됩니다.",
} satisfies Messages<typeof en>;
