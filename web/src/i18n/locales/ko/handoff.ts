// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/handoff";

export default {
  title: "에이전트에게 맡기기",
  titleOpen: "에이전트에게 맡김",
  titleDone: "에이전트가 완료함",
  task: "에이전트가 무엇을 하면 될까요?",
  hint: "맡긴 일을 처리해 달라고 하면 에이전트가 이 노트와 할 일을 찾아요.",
  hintOthers: "내 작업이 아니어서 에이전트가 따로 보여 주고, 하기 전에 먼저 물어봐요.",
  readOnly: "이 노트는 읽을 수만 있고 맡길 수는 없어요.",
  withdraw: "철회",
  clear: "지우기",
  hand: "에이전트에게 맡기기",
  save: "할 일 저장",
  again: "다시 맡기기",
  askedBy: "{{who}} 님이 {{when}} 에이전트에게 맡겼어요.",
  askedByYou: "{{when}} 에이전트에게 맡겼어요.",
  askedByOthers: "이 보관함의 다른 사람이 이 작업을 정하거나 바꿨어요.",
  askedByUnknown: "Kumbu²가 누가 무엇을 썼는지 기록하기 전에 맡겨진 일이에요.",
  waiting: "에이전트를 기다리는 중이에요.",
  doneBy: "{{who}} 님이 {{day}}에 완료로 표시했어요.",
  doneByYou: "{{day}}에 완료로 표시했어요.",
  done: "{{day}}에 완료로 표시됨.",
  voiceSuggestion: "받아쓴 이 글을 정리해 주세요. 문장 부호와 문법을 다듬고 문단과 제목을 넣되, 내 표현은 그대로 살려 주세요. 이해가 안 되는 부분은 짐작하지 말고 나에게 물어봐 주세요.",
} satisfies Messages<typeof en>;
