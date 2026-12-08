// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Kazi",
    things: "kazi",
    loading: "Ninasoma kazi zako…",
    needsConnection: "Kazi zako zinasomwa kwenye seva. Zitaonekana tena utakaporudi mtandaoni.",
    empty: "Hakuna kazi zilizo wazi. Kila mstari kama “- [ ] Piga simu benki” kwenye dokezo huonekana hapa.",
    emptyVault: "Hakuna kazi zilizo wazi katika {{vault}}.",
    vaults: "Maghala",
    allVaults: "Maghala yote",
    noDate_one: "Bila tarehe · {{count}}",
    noDate_other: "Bila tarehe · {{count}}",
    ticked: "Imekamilika: {{title}}",
  },
  groups: { overdue: "Zilizochelewa", today: "Leo", week: "Siku 7 zijazo", later: "Baadaye", noDate: "Bila tarehe" },
  meta: {
    due: "mwisho {{day}}",
    scheduled: "imepangwa {{day}}",
    starts: "inaanza {{day}}",
    repeats: "inajirudia {{rule}}",
    priority: { highest: "kipaumbele cha juu kabisa", high: "kipaumbele cha juu", medium: "kipaumbele cha kati", low: "kipaumbele cha chini", lowest: "kipaumbele cha chini kabisa" },
  },
  day: { label: "Kazi" },
  whatsOn: { title: "Kazi", all: "Kazi zote" },
} satisfies Messages<typeof en>;
