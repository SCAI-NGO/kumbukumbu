// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "의미 검색",
    pdfText: "PDF 읽기",
    driveIndex: "드라이브 색인",
    reEncryption: "다시 암호화",
    pdfNotes: "PDF를 노트로 변환",
    other: "백그라운드 작업",
  },
  section: {
    needs: "확인 필요",
    running: "실행 중",
    waiting: "대기 중",
    paused: "일시 중지됨",
  },
  reason: {
    failed: "색인하지 못한 파일: {{n}}개. 단어로만 검색돼요.",
    budget: "이번 달 의미 검색 예산을 다 썼어요. {{date}}에 저절로 이어져요. 그때까지 아직 색인되지 않은 항목은 단어로 검색돼요.",
    rate: "이 서버가 분당 토큰을 제한해서 천천히 진행돼요.",
    providerDown: "임베딩 모델이나 제공업체가 응답하지 않아요. 응답하면 저절로 이어져요.",
    modelPreparing: "임베딩 모델을 아직 불러오는 중이에요. 저절로 시작돼요.",
    sidecarDown: "PDF 리더가 응답하지 않아요. 응답하면 저절로 이어져요.",
    nextCheck: "15분 안에 드라이브를 다음에 확인할 때 이어져요.",
    retry: "마지막 시도가 실패했어요. 서버가 저절로 다시 시도해요.",
    unauthorised: "드라이브 서버가 비밀번호를 거부해서 이 드라이브를 더는 확인하지 않아요.",
    outOfSpace: "저장 공간이 가득 차서 이 드라이브의 나머지는 색인되지 않아요.",
    turn: "차례를 기다리고 있어요.",
  },
  page: {
    intro: "서버가 내 보관함를 위해 아직 하고 있는 일이에요. 나가도 계속 진행돼요.",
    offline: "오프라인에서는 서버가 무엇을 하는지 물어볼 수 없어요.",
    emptyTitle: "실행 중인 작업이 없어요",
    empty: "모든 노트와 PDF가 색인되었어요.",
    left: "{{n}}개 남음",
    of: "{{total}}개 중 {{done}}개",
    pages: "{{total}}쪽 중 {{done}}쪽",
    showQueue: "대기열 보기",
    showFailed: "어떤 파일인지 보기",
    hide: "파일 숨기기",
    now: "지금",
    more: "외 {{n}}개",
    queueEmpty: "대기열이 비어 있어요.",
    retry: "다시 시도",
    driveSettings: "드라이브 설정 열기",
    review: "초안 검토",
    openNote: "노트 열기",
  },
  side: {
    working: "백그라운드에서 작업 중",
    needs_one: "확인이 필요한 백그라운드 작업 {{n}}개",
    needs_other: "확인이 필요한 백그라운드 작업 {{n}}개",
  },
} satisfies Messages<typeof en>;
