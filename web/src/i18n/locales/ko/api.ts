// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "비밀번호가 필요해서 아무것도 하지 않았어요.",
    unreachable: "지금은 서버에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.",
    unexpected: "문제가 생겼어요. 다시 시도해 주세요.",
    server: "서버에 문제가 생겼어요. 잠시 후 다시 시도해 주세요.",
    fault: "서버에 문제가 생겼어요(오류 {{fault}}). 다시 시도해 보고, 계속 생기면 이 오류 번호를 관리자에게 알려 주세요.",
  },
  storage: {
    free: "휴지통을 비우거나 관리자에게 용량을 늘려 달라고 요청하세요.",
    freeWithArchive: "휴지통이나 아카이브를 비우거나 관리자에게 용량을 늘려 달라고 요청하세요.",
    full: "저장 공간이 가득 찼어요. {{free}}",
    fullOf: "저장 공간이 가득 찼어요({{limit}}). {{free}}",
  },
  writer: {
    you: "나",
    device: "Obsidian에서 나({{device}})",
    agent: "에이전트 {{writer}}",
    agentOfAnother: "다른 사용자의 에이전트",
    agentOfFormer: "이전 멤버의 에이전트",
  },
  counts: {
    changed_one: "{{count}}개 변경",
    changed_other: "{{count}}개 변경",
    added_one: "{{count}}개 추가",
    added_other: "{{count}}개 추가",
    renamed_one: "{{count}}개 이름 변경",
    renamed_other: "{{count}}개 이름 변경",
    deleted_one: "{{count}}개 삭제",
    deleted_other: "{{count}}개 삭제",
    restored_one: "{{count}}개 복원",
    restored_other: "{{count}}개 복원",
    folders_one: "폴더 {{count}}개",
    folders_other: "폴더 {{count}}개",
  },
  publications: {
    changed: "보관함에 변경 사항이 있어요. 목록을 다시 확인해 주세요.",
  },
  refusal: {
    closing: "{{vault}}은(는) 읽기 전용이에요. 소유자가 계정을 삭제해서 곧 닫혀요.",
    ownerInactive: "소유자의 계정이 비활성화된 동안 {{vault}}은(는) 읽기 전용이에요.",
    readOnly: "{{vault}}은(는) 읽기만 할 수 있어요.",
    structural: "{{vault}}을(를) 관리할 수 있는 사람만 보드의 열을 바꿀 수 있어요.",
    protected: "{{name}}은(는) 읽기 전용이에요.",
  },
  protection: {
    readOnly: "읽기 전용",
    byYou: "읽기 전용, 내가 설정",
    byOwner: "읽기 전용, 소유자가 설정",
    vaultByYou: "{{vault}}은(는) 읽기 전용이에요. 내가 설정했어요",
    vaultByOwner: "{{vault}}은(는) 읽기 전용이에요. 소유자가 설정했어요",
    marked: "읽기 전용으로 표시했어요",
    cleared: "더 이상 읽기 전용이 아니에요",
    notForAi: {
      label: "AI 사용 안 함",
      byYou: "AI 사용 안 함, 내가 설정: 내 에이전트에게 숨김",
      byYouAll: "AI 사용 안 함, 내가 설정: 모든 에이전트에게 숨김",
      byOwner: "AI 사용 안 함, 소유자가 설정: 모든 에이전트에게 숨김",
      hint: "에이전트에게 숨기기: 에이전트가 보거나 바꿀 수 없어요",
      marked: "에이전트에게 숨겼어요",
      cleared: "에이전트가 다시 볼 수 있어요",
    },
  },
  owner: {
    gone: "소유자",
  },
  duplicate: {
    tooMany: "{{name}}의 사본이 이미 99개 있어요. 하나의 이름을 바꾼 뒤 다시 시도해 주세요.",
  },
} satisfies Messages<typeof en>;
