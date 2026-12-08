// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "#{{tag}} 태그가 붙은 노트",
  },
  rename: {
    action: "#{{tag}} 이름 바꾸기…",
    button: "태그 이름 바꾸기…",
    title: "#{{tag}} 이름 바꾸기",
    inVault: "{{vault}} 보관함에서: 본문과 프런트매터에 있는 모든 #{{tag}}와 그 아래에 중첩된 모든 태그.",
    newName: "새 이름",
    invalid: "태그는 문자, 숫자, _, -, /로 이루어지고 공백이 없어야 하며, 숫자로만 이루어질 수는 없어요.",
    same: "이미 그 이름이에요. 바뀌는 게 없어요.",
    merges: "#{{tag}}이(가) 이미 있어요. 두 태그가 하나로 합쳐져요.",
    looking: "바뀔 줄을 찾는 중…",
    none: "{{vault}}에 #{{tag}} 태그가 붙은 노트가 없어요.",
    tags_one: "태그 {{count}}개",
    tags_other: "태그 {{count}}개",
    found_one: "노트 {{count}}개에서 {{tags}}",
    found_other: "노트 {{count}}개에서 {{tags}}",
    notes: "바뀌는 줄",
    lineBecomes: "{{line}}번째 줄: ‘{{before}}’이(가) ‘{{after}}’(으)로 바뀌어요",
    lineGoes: "{{line}}번째 줄: 목록에 이미 태그가 있어서 ‘{{before}}’이(가) 빠져요",
    leftOut: "그대로 두는 노트:",
    reason: {
      structural: "보관함을 관리할 수 있는 사람만 보드를 바꿀 수 있어요",
      frontmatter: "프런트매터의 태그가 안전하게 바꿀 수 없는 방식으로 쓰여 있어요. 직접 바꿔 주세요",
    },
    submit: "이름 바꾸기",
    renamed_one: "노트 {{count}}개에서 {{renamed}}의 이름을 바꿨어요",
    renamed_other: "노트 {{count}}개에서 {{renamed}}의 이름을 바꿨어요",
    changedSince: "이름을 바꾸지 않았어요. 미리 보기 이후에 {{notes}}이(가) 바뀌었어요. 미리 보기를 다시 보여 드려요.",
    expired: "이름을 바꾸지 않았어요. 미리 보기가 만료되었거나 이미 사용됐어요. 미리 보기를 다시 보여 드려요.",
    failed: "{{error}} 미리 보기를 다시 보여 드려요.",
  },
} satisfies Messages<typeof en>;
