// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "{{when}} 기준 스냅샷",
  download: ".zip으로 다운로드",
  downloadFailed: ".zip을 다운로드하지 못했어요. 링크를 다시 열고 다시 시도해 주세요.",
  scripts: "이 스킬에는 스크립트가 들어 있어요. Kumbu²는 스크립트를 실행하지 않지만, 스킬을 넘겨받은 하네스는 실행할 수도 있어요.",
  add: "내 스킬에 추가",
  needsAccount: "이 서버의 계정이 필요해요.",
  files: "파일",
  loading: "불러오는 중…",
  none: "이 링크로는 공유된 스킬을 열 수 없어요. 코드가 잘못되었거나 스킬 공유가 끝났어요.",
  off: "이 서버에서는 공유된 스킬을 열 수 없어요.",
  busy: "시도 횟수가 너무 많아요. 1분 뒤에 다시 시도해 주세요.",
  failed: "스킬을 불러오지 못했어요. 나중에 다시 시도해 주세요.",
} satisfies Messages<typeof en>;
