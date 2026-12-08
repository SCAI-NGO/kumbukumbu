// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "노트를 여는 중…",
  },
  passwordPrompt: {
    title: "비밀번호 확인",
    text: "이 기기에서 비밀번호를 입력한 지 시간이 꽤 지났어요. 계속하려면 다시 입력해 주세요.",
    confirm: "확인",
  },
  passwordField: {
    show: "비밀번호 보기",
    hide: "비밀번호 숨기기",
    policy: "12자 이상이어야 하고, 흔히 쓰는 비밀번호는 쓸 수 없어요.",
    weakest: "사용자 이름과 비밀번호는 패스키를 쓰는 GitHub 로그인보다 덜 안전해요. 그 방식은 나중에 지원할 예정이에요.",
  },
  sharedVaults: {
    giveMembers_one: "<b>멤버에게 7일 주기</b>: 멤버가 필요한 내용을 내보낼 수 있도록 7일 동안 읽기 전용으로 남겨 둔 뒤 삭제해요.",
    giveMembers_other: "<b>멤버에게 7일 주기</b>: 멤버가 필요한 내용을 내보낼 수 있도록 각각 7일 동안 읽기 전용으로 남겨 둔 뒤 삭제해요.",
    deleteNow_one: "<b>지금 모두에게서 삭제</b>: 바로 삭제되고, 각 멤버에게 소유자가 삭제했다고 알려요.",
    deleteNow_other: "<b>지금 모두에게서 삭제</b>: 각각 바로 삭제되고, 각 멤버에게 소유자가 삭제했다고 알려요.",
  },
  toast: {
    dismiss: "닫기",
  },
  sheet: {
    close: "{{title}} 닫기",
  },
  confirmTyped: {
    password: "비밀번호",
    typeWord: "확인하려면 <word>{{word}}</word>을(를) 입력하세요",
  },
  listFilter: {
    all: "전체",
    status: "상태",
    showing: "{{total}}개 중 {{shown}}개 표시",
    showAll: "모두 보기",
    noMatch: "일치하는 {{noun}}이(가) 없어요.",
  },
  list: {
    search: "{{things}} 검색",
    filters: "필터",
    noMatch: "‘{{query}}’와(과) 일치하는 {{things}}이(가) 없어요.",
    earlier_one: "이전 {{count}}개",
    earlier_other: "이전 {{count}}개",
    pages: "페이지",
    range: "{{total}}개 중 {{from}}–{{to}}",
    previousPage: "이전 페이지",
    nextPage: "다음 페이지",
    actions: "작업",
    actionsFor: "{{title}} 작업",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "먼저 복구 키를 저장하세요",
    file: "Kumbu² 복구 키\n\n{{key}}\n\n비밀번호 관리자처럼 안전한 곳에 보관하고, 이 기기에는 두지 마세요.\n사용자 이름과 함께 쓰면 새 비밀번호를 정하고 노트를 열 수 있으니, 둘 다 가진 사람은 내 계정을 쓸 수 있어요.\n이 키는 한 번만 표시돼요. Kumbu²에서 다시 보여 줄 수 없어요.\n",
    lead: "지금만 표시돼요. 비밀번호를 잊으면 이 키가 노트로 돌아갈 유일한 방법이에요. 관리자를 포함해 누구도 대신 재설정해 줄 수 없어요.",
    label: "복구 키",
    download: "다운로드",
    copyAgain: "다시 복사",
    copyFailed: "복사하지 못했어요. 키를 선택해서 직접 복사하거나 다운로드하세요.",
    stored: "복구 키를 비밀번호 관리자처럼 안전한 곳에 저장했어요.",
    first: "먼저 키를 다운로드하거나 복사하세요.",
    leaveTitle: "복구 키를 저장하지 않았어요",
    leaveText: "복구 키가 없으면 비밀번호를 잊었을 때 노트를 잃게 돼요. 이 키는 다시 볼 수 없어요.",
  },
  leave: {
    stay: "머무르기",
    leave: "저장하지 않고 나가기",
  },
  appError: {
    pageTitle: "이 페이지를 불러오지 못했어요",
    loadTitle: "불러오지 못했어요",
    updated: "그사이 Kumbu²가 업데이트됐을 수 있어요. 대개 새로 고치면 해결돼요.",
    reload: "새로 고침",
    openVaults: "보관함 열기",
    blockFailed: "이 블록을 표시하지 못했어요. 노트의 나머지 부분은 괜찮고, 쓰기 모드에서 블록의 텍스트를 볼 수 있어요.",
  },
} satisfies Messages<typeof en>;
