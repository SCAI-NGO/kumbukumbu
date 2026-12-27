// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "이 노트는 {{provider}}(으)로 전송돼요",
    picture: "이 이미지는 {{provider}}(으)로 전송돼요",
    pdf: "이 PDF는 {{provider}}(으)로 전송돼요",
    dictate: "말한 내용은 {{provider}}(으)로 전송돼요",
  },
  ai: "제공자는 AI 작업의 대상인 노트, 이미지 또는 PDF 페이지를 받고, 작업에 필요하면 내가 고른 링크된 노트와 용어집도 받아요. 보관함 전체가 가는 일은 없어요.",
  voice: "제공자는 소리 내어 읽어 주는 텍스트와, 받아쓰기를 할 때 내가 말한 내용을 받아요.",
  terms: "{{provider}}이(가) 그것을 얼마나 오래, 무엇을 위해 보관하는지는 Kumbu²가 아니라 그쪽 약관이 정해요.",
  once: "Kumbu²는 제공자마다 한 번만 물어봐요.",
  notNow: "나중에",
  notSent: "아무것도 전송되지 않았어요.",
  ownKey: {
    ai: "내 키를 쓰면 AI 작업의 대상이 {{provider}}(으)로 전송되고, 그쪽과 맺은 내 계약을 따라요.",
    voice: "내 키를 쓰면 소리 내어 읽는 텍스트와 받아쓰기 내용이 {{provider}}(으)로 전송되고, 그쪽과 맺은 내 계약을 따라요.",
    search: "내 키를 쓰면 그 키를 고른 보관함의 텍스트와 그 안에서의 검색이 {{provider}}(으)로 전송되고, 그쪽과 맺은 내 계약을 따라요.",
  },
  agents: "에이전트가 읽는 내용은 그 AI를 제공하는 회사로 가고, 그 회사와 맺은 약관을 따라요. 필요한 보관함만 주세요.",
  vault: {
    ready: "더 나은 의미 검색이 준비됐어요. 이를 위해 <em>{{vault}}</em>에 있는 모든 섹션의 텍스트가 지금, 그리고 바뀔 때마다 <em>{{provider}}</em>(으)로 전송되고, 검색하는 내용도 전송돼요.",
    keep: "이 서버에 그대로 두기",
    there: "<em>{{vault}}</em>의 의미 검색은 이 서버의 설정에 따라 <em>{{provider}}</em>에서 실행돼요. 모든 섹션의 텍스트가 지금, 그리고 바뀔 때마다 그곳으로 전송되고, 검색하는 내용도 전송돼요.",
    allRight: "알겠어요",
    back: "대신 이 서버 사용",
  },
} satisfies Messages<typeof en>;
