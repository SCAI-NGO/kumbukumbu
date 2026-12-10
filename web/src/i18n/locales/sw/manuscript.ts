// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Mswada",
  print: "Piga chapa au hifadhi kama PDF…",
  word: "Hamisha nje kama Word…",
  loading: "Inasoma madokezo…",
  noFolder: "Folda hii haipo tena.",
  tooMany: "Folda hii ina madokezo {{count}}, zaidi ya {{most}} ambayo mswada unaweza kukusanya. Kusanya folda ndogo zaidi, au taja sura katika orodha ya compile:.",
  listTooLong: "Mswada unaweza kukusanya hadi madokezo {{most}}: sehemu iliyobaki ya orodha ya compile: imeachwa.",
  orderTree: "Kwa mpangilio wa mti. Dokezo lililo hapa lenye orodha ya compile: katika sifa zake huamua mpangilio badala yake.",
  orderListed: "Kwa mpangilio wa orodha ya compile: ya folda hii.",
  missing: "Hazikupatikana katika folda hii: {{names}}",
  empty: "Hakuna madokezo ya kukusanya hapa.",
} satisfies Messages<typeof en>;
