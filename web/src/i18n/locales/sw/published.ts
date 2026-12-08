// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Yaliyochapishwa",
  things: "madokezo yaliyochapishwa",
  lead: "Madokezo ya maghala yako ambayo yeyote mwenye kiungo chake anaweza kusoma, kama nakala yake ilivyotengenezwa.",
  off: "Uchapishaji umezimwa kwenye seva hii, kwa hiyo viungo havionyeshi chochote hadi uwashwe tena. Kuacha kuchapisha bado kunafanya kazi.",
  empty: "Madokezo unayochapisha yataonekana hapa, pamoja na viungo vyake.",
  copyFailed: "Kiungo hakikuweza kunakiliwa.",
  snapshot: "picha ya hali {{when}}",
  linked_one: "dokezo {{n}} lililounganishwa",
  linked_other: "madokezo {{n}} yaliyounganishwa",
  by: "na “{{name}}”",
  openNote: "Fungua dokezo",
  openPublic: "Fungua ukurasa wa umma",
  compare: "Linganisha na nakala",
  unpublish: "Acha kuchapisha…",
  changed: "Limebadilishwa",
  updateCopy: "Sasisha nakala",
  copyLink: "Nakili kiungo",
  autoOn: "inasasishwa kiotomatiki",
  autoTurnOn: "Sasisha kiotomatiki",
  autoOff: "Acha kusasisha kiotomatiki",
} satisfies Messages<typeof en>;
