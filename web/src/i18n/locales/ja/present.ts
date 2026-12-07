// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "プレゼンテーション",
  nothing: "このノートには表示する内容がありません。",
  previous: "前のスライド",
  next: "次のスライド",
  end: "プレゼンテーションを終了",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
