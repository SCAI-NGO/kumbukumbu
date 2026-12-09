// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Fuatilia mabadiliko",
  title: "Zinazofuatiliwa",
  changes_one: "Badiliko {{n}}",
  changes_other: "Mabadiliko {{n}}",
  none: "Hakuna jipya tangu ulipoangalia mara ya mwisho",
  markAllSeen: "Weka zote kama zimeonekana",
  gone: "Imefutwa, kwa hivyo haifuatiliwi tena",
  notes: "Madokezo yaliyobadilika katika {{folder}}",
} satisfies Messages<typeof en>;
