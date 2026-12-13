// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Ongeza kutoka",
    titleOne: "Ongeza kutoka {{source}}",
    into: "Ndani ya {{folder}}",
    source: "Chanzo",
  },
  movesNeedConnection: "Inahitaji muunganisho: viungo vinavyoelekea kwake husasishwa kwenye seva.",
} satisfies Messages<typeof en>;
