// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "원고",
  print: "인쇄 또는 PDF로 저장…",
  word: "Word로 내보내기…",
  loading: "노트를 읽는 중…",
  noFolder: "이 폴더가 더 이상 없어요.",
  tooMany: "이 폴더에는 노트가 {{count}}개 있어서, 원고로 엮을 수 있는 최대 {{most}}개를 넘어요. 더 작은 폴더를 엮거나 compile: 목록에 챕터를 지정해 주세요.",
  listTooLong: "원고에는 노트를 최대 {{most}}개까지 엮어요. compile: 목록의 나머지는 빠져요.",
  orderTree: "트리 순서대로예요. 속성에 compile: 목록이 있는 노트가 여기 있으면 그 순서를 따라요.",
  orderListed: "이 폴더의 compile: 목록 순서대로예요.",
  missing: "이 폴더에서 찾을 수 없어요: {{names}}",
  empty: "여기에는 엮을 노트가 없어요.",
} satisfies Messages<typeof en>;
