// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² {{version}} 버전을 불러오지 못했어요. 페이지를 새로 고치거나 관리자에게 문의해 주세요.",
    dismiss: "닫기",
    label: "업데이트",
    available: "Kumbu² {{version}} 버전을 사용할 수 있어요",
    update: "업데이트",
    updatedLabel: "업데이트 완료",
    updated: "{{version}}(으)로 업데이트했어요",
  },
  installHint: { label: "Kumbu²를 앱으로 설치", how: "방법 보기", notNow: "나중에" },
} satisfies Messages<typeof en>;
