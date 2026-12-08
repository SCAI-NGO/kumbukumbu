// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Wewe", others: "Watu wengine", agents: "Mawakala" },
  chart: {
    legend: "Ufafanuzi",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Maandishi kwa siku. Vitufe vya mishale vinakupeleka kati ya siku.",
  },
  page: {
    offline: "Chati ya shughuli inahitaji muunganisho na seva.",
    intro_one: "Madokezo na faili zilizoandikwa kwa siku, katika siku {{n}} iliyopita. Dokezo huhesabiwa mara moja kwa kila kipindi cha uandishi ndani yake, bila kujali lilihifadhiwa mara ngapi.",
    intro_other: "Madokezo na faili zilizoandikwa kwa siku, katika siku {{n}} zilizopita. Dokezo huhesabiwa mara moja kwa kila kipindi cha uandishi ndani yake, bila kujali lilihifadhiwa mara ngapi.",
    vaults: "Maghala",
    allVaults: "Maghala yote",
    quiet: "Hakuna kilichoandikwa katika kipindi hiki. Maandishi yanahesabiwa kuanzia Kumbu² 0.9.0.",
  },
} satisfies Messages<typeof en>;
