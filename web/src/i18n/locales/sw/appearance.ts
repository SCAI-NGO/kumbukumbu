// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Inatumika mara moja. Inahifadhiwa kwenye kifaa hiki tu.",
  language: {
    title: "Lugha",
    label: "Lugha ya Kumbu²",
    browser: "Lugha ya kivinjari ({{language}})",
    notes: "Madokezo yako yanabaki kama ulivyoyaandika. Ujumbe kutoka kwa seva, kama vile hitilafu, uko kwa Kiingereza.",
  },
  theme: {
    title: "Mandhari",
    mode: "Hali",
    followSystem: "Fuata mfumo",
    dark: "Giza",
    light: "Mwanga",
    whichSlot: "Mandhari ya kuchagua",
    atNight: "Usiku",
    byDay: "Mchana",
    atNightGrid: "Mandhari ya usiku",
    byDayGrid: "Mandhari ya mchana",
    darkGrid: "Mandhari za giza",
    lightGrid: "Mandhari za mwanga",
  },
  textSize: {
    title: "Ukubwa wa maandishi",
    zoom: "Kiolesura",
    reader: "Hali ya kusoma",
    write: "Hali ya kuandika",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Chai ya asubuhi pale Mombasa inasomeka kwa ukubwa unaouchagua hapa.",
    writeSample: "## Hali ya kuandika, kwa **Markdown**",
    reset: "Rudisha chaguo-msingi",
  },
} satisfies Messages<typeof en>;
