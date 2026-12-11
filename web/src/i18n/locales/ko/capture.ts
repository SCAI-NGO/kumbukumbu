// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Kumbu²로 공유됨",
  goesTo: "공유한 항목 저장 위치",
  note: "노트",
  inbox: "Inbox",
  choose: "다른 노트 선택…",
  newNote: "새 노트…",
  back: "뒤로",
  name: "이름",
  folder: "폴더",
  topLevel: "{{vault}} (최상위)",
  useName: "이 이름 사용",
  exists: "{{name}} 노트가 이미 있어요.",
  badName: "이 이름은 쓸 수 없어요. 비워 두거나, 점으로 시작하거나, / \\ : * ? \" < > | 또는 보이지 않는 문자를 넣거나, Windows 예약 이름(CON 등)을 쓰거나, 255바이트를 넘을 수 없어요.",
  empty: "여기에는 노트가 없어요.",
  gone: "그 노트는 이제 없어요.",
  saveTo: "{{vault}} › {{note}}에 저장",
  retry: "다시 시도",
  discard: "버리기",
  saved: "{{vault}} › {{name}}에 저장했어요",
  open: "열기",
  nothing: "저장을 기다리는 항목이 없어요. 다른 앱에서 텍스트, 링크, 파일을 Kumbu²로 공유해 보세요. Kumbu²를 앱으로 설치하면 Android와 컴퓨터의 Chrome 또는 Edge에서 쓸 수 있어요.",
  noVault: "여기에 저장할 수 있는, 쓰기 권한이 있는 보관함이 없어요.",
  full: "이 공유는 보관되지 않았어요. 이 기기에는 최대 {{count}}개, 모두 합쳐 {{size}}까지만 기다릴 수 있어요. 기다리는 항목을 저장하거나 버린 다음 다시 공유해 주세요.",
} satisfies Messages<typeof en>;
