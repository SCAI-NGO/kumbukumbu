// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "這則筆記會傳送到 {{provider}}",
    picture: "這張圖片會傳送到 {{provider}}",
    pdf: "這份 PDF 會傳送到 {{provider}}",
    dictate: "你說的話會傳送到 {{provider}}",
  },
  ai: "供應商會收到 AI 動作處理的內容：筆記、圖片或 PDF 的頁面；動作需要時，還有你選擇的連結筆記和你的詞彙表。絕不會是整個筆記庫。",
  voice: "供應商會收到朗讀給你聽的文字，以及你聽寫時說的話。",
  terms: "{{provider}} 會保留多久、作何用途，由對方的條款決定，而不是 Kumbu²。",
  once: "Kumbu² 對每個供應商只詢問一次。",
  notNow: "現在不要",
  notSent: "沒有傳送任何內容。",
  ownKey: {
    ai: "使用你的金鑰時，AI 動作處理的內容會依你與對方的合約傳送到 {{provider}}。",
    voice: "使用你的金鑰時，朗讀的文字和你聽寫的內容會依你與對方的合約傳送到 {{provider}}。",
    search: "使用你的金鑰時，你選用它的筆記庫的文字，以及你在其中的搜尋，會依你與對方的合約傳送到 {{provider}}。",
  },
  agents: "代理程式讀取的內容會傳送到其 AI 背後的公司，並適用你與該公司的條款。只給它需要的筆記庫。",
  vault: {
    ready: "更好的語意搜尋已準備就緒。為此，<em>{{vault}}</em> 中每個段落的文字會傳送到 <em>{{provider}}</em>，現在以及每次變更時都會，你搜尋的內容也一樣。",
    keep: "留在這台伺服器",
    there: "依這台伺服器的設定，<em>{{vault}}</em> 的語意搜尋在 <em>{{provider}}</em> 執行：每個段落的文字會傳送到那裡，現在以及每次變更時都會，你搜尋的內容也一樣。",
    allRight: "好",
    back: "改用這台伺服器",
  },
} satisfies Messages<typeof en>;
