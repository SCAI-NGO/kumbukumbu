// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "기록 · {{vault}}",
  needsConnection: "기록을 보려면 연결이 필요해요. 다시 온라인이 되면 돌아와요.",
  tabs: {
    changes: "변경",
    activity: "활동",
    checkpoints: "체크포인트",
    trash: "휴지통",
    access: "접근",
    fetchLog: "가져오기 기록",
  },
  changes: {
    loading: "불러오는 중…",
    things: "변경",
    empty: "최근 여기에서 바뀐 내용이 없어요.",
  },
  trash: {
    files_one: "파일 {{n}}개",
    files_other: "파일 {{n}}개",
    removed: "{{ago}} {{by}} 님이 삭제",
    goneForGood: "{{ago}} 영구 삭제됨",
    restore: "복원",
    deleteOne: "{{name}} 영구 삭제…",
    lead_one: "{{n}}일 동안 보관한 뒤 영구 삭제돼요. 복원하면 원래 있던 곳으로 돌아가요.",
    lead_other: "{{n}}일 동안 보관한 뒤 영구 삭제돼요. 복원하면 원래 있던 곳으로 돌아가요.",
    restored: "복원했어요",
    restoredTo: "<name>{{name}}</name>을(를) {{place}}에 복원했어요.",
    loading: "휴지통 불러오는 중…",
    things: "삭제한 파일",
    empty: "휴지통이 비어 있어요.",
    emptyButton: "휴지통 비우기…",
    deleteQuestion: "{{name}}을(를) 영구 삭제할까요?",
    emptyQuestion: "{{vault}}의 휴지통을 비울까요?",
    deleteText: "휴지통 보관 기간이 끝나기를 기다리지 않고 지금 영구 삭제돼요. 기록도 함께 삭제돼요. 이 작업은 되돌릴 수 없어요.",
    emptyText_one: "휴지통의 항목 {{n}}개가 지금 영구 삭제되고, 기록도 함께 삭제돼요. 이 작업은 되돌릴 수 없어요.",
    emptyText_other: "휴지통의 항목 {{n}}개가 모두 지금 영구 삭제되고, 기록도 함께 삭제돼요. 이 작업은 되돌릴 수 없어요.",
    deletePermanently: "영구 삭제",
    emptyAction: "휴지통 비우기",
  },
} satisfies Messages<typeof en>;
