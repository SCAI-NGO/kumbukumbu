// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² はバージョン {{version}} を読み込めませんでした。ページを再読み込みするか、管理者に問い合わせてください。",
    dismiss: "閉じる",
    label: "アップデート",
    available: "Kumbu² {{version}} が利用可能です",
    update: "アップデート",
    updatedLabel: "アップデート済み",
    updated: "{{version}} にアップデートしました",
  },
  installHint: { label: "Kumbu² をアプリとしてインストール", how: "方法", notNow: "今はしない" },
} satisfies Messages<typeof en>;
