// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "網站資訊",
  privacy: "隱私權",
  label: "法律資訊",
  title: "網站資訊與隱私權聲明",
  none: "這台伺服器沒有提供網站資訊或隱私權聲明。",
  back: "回到 Kumbu²",
  noBanner: "沒有 Cookie 橫幅：Kumbu² 只保留運作所需的資料，沒有任何分析，也不做追蹤。",
} satisfies Messages<typeof en>;
