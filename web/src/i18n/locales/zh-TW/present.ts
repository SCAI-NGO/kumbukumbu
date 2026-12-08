// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "簡報",
  nothing: "這則筆記沒有可以簡報的內容。",
  previous: "上一張投影片",
  next: "下一張投影片",
  end: "結束簡報",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
