// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "외부에서 추가",
    titleOne: "{{source}}에서 추가",
    into: "추가 위치: {{folder}}",
    source: "출처",
  },
  zotero: {
    search: "Zotero 라이브러리를 검색하거나 링크, 키, DOI를 붙여 넣으세요",
    library: "라이브러리",
    myLibrary: "내 라이브러리",
    collection: "컬렉션",
    allItems: "모든 항목",
    annotated: "주석 있는 항목만",
    pdf: "PDF",
    noPdf: "PDF 없음",
    annotations_one: "주석 {{n}}개",
    annotations_other: "주석 {{n}}개",
    direct: "입력한 그대로 추가됩니다",
    already: "이미 <note>{{path}}</note>에 있음",
    joins: "이미 <note>{{path}}</note>에 있음({{name}} 님이 추가): 내 주석이 여기에 더해집니다",
    joinsUnnamed: "이미 <note>{{path}}</note>에 있음: 내 주석이 여기에 더해집니다",
    private_one: "내 주석 중 {{n}}개는 Zotero에서 private 태그가 붙어 있어 이 공유 보관함에 들어가지 않습니다.",
    private_other: "내 주석 중 {{n}}개는 Zotero에서 private 태그가 붙어 있어 이 공유 보관함에 들어가지 않습니다.",
    connect: "먼저 Zotero 라이브러리를 연결하세요: <settings>설정 › Zotero</settings>. 연결하지 않아도 이 보관함의 Zotero 항목은 모두 읽을 수 있습니다.",
    none: "이 라이브러리에 맞는 항목이 없습니다.",
    selected: "선택됨",
    add: "항목 추가",
    addN_one: "항목 {{n}}개 추가",
    addN_other: "항목 {{n}}개 추가",
    added: "<note>{{path}}</note>(으)로 추가됨",
    outcomes: "결과",
    tooMany: "한 번에 최대 {{max}}개까지입니다.",
  },
  movesNeedConnection: "연결 필요: 이 문서로 향하는 링크는 서버에서 업데이트됩니다.",
} satisfies Messages<typeof en>;
