// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "인증 앱의 코드",
    signInLabel: "인증 앱의 코드 또는 복구 코드",
    hint: "Bitwarden, Aegis, 2FAS 같은 앱에 표시되는 6자리 숫자예요.",
  },
  stepUp: {
    usePassword: "대신 비밀번호 사용",
    useCode: "대신 코드 사용",
  },
  signIn: {
    lead: "이 계정은 2단계 로그인을 사용해요. 인증 앱에 지금 표시된 코드를 입력하세요.",
    submit: "로그인",
    back: "뒤로",
    removed: "관리자가 {{date}}에 2단계 로그인을 해제했어요. 설정 › 계정에서 다시 설정하세요.",
  },
  forgot: {
    lead: "이 계정은 2단계 로그인을 사용해요. 인증 앱의 코드나 복구 코드를 입력하세요.",
  },
  row: {
    title: "2단계 로그인",
    off: "꺼짐. 켜면 로그인할 때 인증 앱의 코드도 물어봐요.",
    on: "{{date}}부터 켜짐. 남은 복구 코드: {{left}}개.",
    setUp: "설정…",
    newCodes: "새 복구 코드…",
    turnOff: "끄기…",
  },
  setup: {
    title: "2단계 로그인 설정",
    scan: "인증 앱(Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password)으로 이 코드를 스캔하세요.",
    qr: "인증 앱으로 스캔할 QR 코드",
    manual: "또는 이 키를 앱에 입력하세요",
    copyKey: "키 복사",
    confirm: "제대로 되는지 확인하려면 앱에 지금 표시된 코드를 입력하세요.",
    turnOn: "켜기",
    busy: "준비 중…",
  },
  codes: {
    title: "복구 코드",
    lead: "휴대폰을 잃어버렸을 때 각 코드로 인증 앱 대신 한 번 로그인할 수 있어요. 비밀번호 관리자에 보관하거나 인쇄해 두세요. 지금만 표시돼요.",
    label: "복구 코드",
    download: "다운로드",
    file: "Kumbu² 2단계 로그인 복구 코드. 각 코드는 한 번만 쓸 수 있어요.\n\n{{codes}}\n",
    stored: "이 코드를 보관했어요",
    first: "먼저 다운로드하거나 복사하세요.",
    lock: "먼저 복구 코드를 저장하세요",
    leaveTitle: "복구 코드를 저장하지 않았어요",
    leaveText: "코드가 없으면 휴대폰을 잃어버렸을 때 관리자가 도와줄 때까지 로그인할 수 없어요. 이 코드는 다시 볼 수 없어요.",
  },
  newCodes: {
    title: "새 복구 코드",
    text: "기존 복구 코드는 더 이상 쓸 수 없고, 새 코드 10개가 한 번만 표시돼요.",
    make: "새 코드 만들기",
  },
  turnOff: {
    title: "2단계 로그인을 끌까요?",
    text: "로그인할 때 비밀번호만 물어봐요. 복구 코드는 더 이상 쓸 수 없어요.",
    action: "끄기",
  },
  required: {
    title: "2단계 로그인 설정",
    lead: "이 서버는 모든 사람에게 인증 앱의 코드로도 로그인하도록 요구해요. 계속하려면 설정하세요.",
    start: "지금 설정",
    signOut: "로그아웃",
    signOutFailed: "로그아웃하지 못했어요. 다시 시도하세요.",
  },
  admin: {
    column: "2단계",
    on: "2단계 로그인 켜짐",
    remove: "2단계 로그인 해제…",
    removePrimary: "최고 관리자의 2단계 로그인은 최고 관리자 본인만 설정에서 끌 수 있어요.",
    removeTitle: "{{name}} 님의 2단계 로그인을 해제할까요?",
    removeText: "복구 코드가 남지 않은 채 휴대폰을 잃어버린 경우를 위한 거예요. {{name}} 님은 이후 비밀번호만으로 로그인하고, 다음 로그인 때 이 사실을 안내받아요.",
    removeAction: "해제",
  },
} satisfies Messages<typeof en>;
