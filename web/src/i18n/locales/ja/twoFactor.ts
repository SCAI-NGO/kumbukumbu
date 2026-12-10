// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "認証アプリのコード",
    signInLabel: "認証アプリのコードまたはリカバリーコード",
    hint: "Bitwarden、Aegis、2FAS などのアプリに表示される6桁の数字です。",
  },
  stepUp: {
    usePassword: "代わりにパスワードを使う",
    useCode: "代わりにコードを使う",
  },
  signIn: {
    lead: "このアカウントでは2段階認証が有効です。認証アプリにいま表示されているコードを入力してください。",
    submit: "サインイン",
    back: "戻る",
    removed: "{{date}} に管理者があなたの2段階認証を解除しました。設定 › アカウントでもう一度設定してください。",
  },
  forgot: {
    lead: "このアカウントでは2段階認証が有効です。認証アプリのコードかリカバリーコードを入力してください。",
  },
  row: {
    title: "2段階認証",
    off: "オフ。オンにすると、サインイン時に認証アプリのコードも求められます。",
    on: "{{date}} からオン。残りのリカバリーコード：{{left}}。",
    setUp: "設定…",
    newCodes: "新しいリカバリーコード…",
    turnOff: "オフにする…",
  },
  setup: {
    title: "2段階認証を設定",
    scan: "認証アプリ（Bitwarden、Aegis、2FAS、Google Authenticator、1Password）でこのコードをスキャンしてください。",
    qr: "認証アプリでスキャンする QR コード",
    manual: "またはこのキーをアプリに入力",
    copyKey: "キーをコピー",
    confirm: "動作を確認するため、アプリにいま表示されているコードを入力してください。",
    turnOn: "オンにする",
    busy: "準備中…",
  },
  codes: {
    title: "リカバリーコード",
    lead: "スマートフォンをなくしたとき、各コードで認証アプリの代わりに1回だけサインインできます。パスワードマネージャーに保存するか、印刷してください。表示されるのは今だけです。",
    label: "リカバリーコード",
    download: "ダウンロード",
    file: "Kumbu² の2段階認証用リカバリーコード。各コードは1回だけ使えます。\n\n{{codes}}\n",
    stored: "これらのコードを保存しました",
    first: "先にダウンロードするかコピーしてください。",
    lock: "先にリカバリーコードを保存してください",
    leaveTitle: "リカバリーコードを保存していません",
    leaveText: "コードがないと、スマートフォンをなくしたとき管理者に助けてもらうまでサインインできません。このコードは二度と表示されません。",
  },
  newCodes: {
    title: "新しいリカバリーコード",
    text: "古いリカバリーコードは使えなくなり、新しいコード10個が1回だけ表示されます。",
    make: "新しいコードを作成",
  },
  turnOff: {
    title: "2段階認証をオフにしますか？",
    text: "サインイン時にはパスワードだけが求められます。リカバリーコードは使えなくなります。",
    action: "オフにする",
  },
  required: {
    title: "2段階認証を設定",
    lead: "このサーバーでは、全員が認証アプリのコードも使ってサインインする必要があります。続けるには設定してください。",
    start: "今すぐ設定",
    signOut: "サインアウト",
    signOutFailed: "サインアウトできませんでした。もう一度お試しください。",
  },
  admin: {
    column: "2段階認証",
    on: "2段階認証オン",
    remove: "2段階認証を解除…",
    removePrimary: "主管理者の2段階認証は、主管理者本人だけが設定でオフにできます。",
    removeTitle: "{{name}} の2段階認証を解除しますか？",
    removeText: "リカバリーコードが残っていない状態でスマートフォンをなくした場合のためのものです。{{name}} はパスワードだけでサインインするようになり、次回のサインイン時にそのことが知らされます。",
    removeAction: "解除",
  },
} satisfies Messages<typeof en>;
