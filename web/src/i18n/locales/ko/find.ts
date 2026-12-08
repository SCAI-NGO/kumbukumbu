// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}}을(를) 이해할 수 없어요. 이름 있는 그룹은 $<name>, 번호 그룹은 $1, 일치 전체는 $&, 달러 기호는 $$로 써 주세요",
  bar: {
    label: "노트에서 찾기",
    find: "찾기",
    noMatches: "일치 항목 없음",
    atOf: "{{at}} / {{total}}",
    atOfMore: "{{at}} / {{total}}+",
    replaced_one: "{{count}}개를 바꿨어요. {{status}}",
    replaced_other: "{{count}}개를 바꿨어요. {{status}}",
    matches: "일치 항목",
    previous: "이전 항목",
    next: "다음 항목",
    close: "찾기 닫기",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "대/소문자 구분",
    wholeWord: "단어 단위로",
    regex: "정규 표현식",
    replace: "바꾸기",
    replaceWith: "바꿀 내용",
    replaceAll: "모두 바꾸기",
  },
} satisfies Messages<typeof en>;
