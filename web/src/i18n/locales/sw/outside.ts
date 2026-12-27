// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Dokezo hili linaenda kwa {{provider}}",
    picture: "Picha hii inaenda kwa {{provider}}",
    pdf: "PDF hii inaenda kwa {{provider}}",
    dictate: "Unachosema kinaenda kwa {{provider}}",
  },
  ai: "Mtoa huduma hupata kile ambacho kitendo cha AI kinakifanyia kazi: dokezo, picha au kurasa za PDF, na kitendo kinapohitaji, madokezo yaliyounganishwa unayochagua na faharasa zako. Kamwe si ghala lote.",
  voice: "Mtoa huduma hupata maandishi unayosomewa kwa sauti na, unapoandika kwa sauti, unachosema.",
  terms: "Muda ambao {{provider}} huyahifadhi, na kwa ajili gani, huamuliwa na masharti yake, si na Kumbu².",
  once: "Kumbu² huuliza mara moja kwa kila mtoa huduma.",
  notNow: "Si sasa",
  notSent: "Hakuna kilichotumwa.",
  ownKey: {
    ai: "Kwa ufunguo wako, kile ambacho kitendo cha AI kinakifanyia kazi kinaenda kwa {{provider}}, chini ya mkataba ulio nao na mtoa huduma huyo.",
    voice: "Kwa ufunguo wako, maandishi yanayosomwa kwa sauti na unachoandika kwa sauti vinaenda kwa {{provider}}, chini ya mkataba ulio nao na mtoa huduma huyo.",
    search: "Kwa ufunguo wako, maandishi ya maghala unayouchagulia na utafutaji wako ndani yake vinaenda kwa {{provider}}, chini ya mkataba ulio nao na mtoa huduma huyo.",
  },
  agents: "Anachosoma wakala kinaenda kwa kampuni iliyo nyuma ya AI yake, chini ya masharti uliyo nayo nayo. Mpe maghala anayohitaji tu.",
  vault: {
    ready: "Utafutaji bora wa kimaana uko tayari. Kwa ajili yake, maandishi ya kila sehemu katika <em>{{vault}}</em> yanatumwa kwa <em>{{provider}}</em>, sasa na kwa kila badiliko, na vilevile unachotafuta.",
    keep: "Baki kwenye seva hii",
    there: "Utafutaji wa kimaana katika <em>{{vault}}</em> unaendeshwa na <em>{{provider}}</em>, kama seva hii ilivyosanidiwa: maandishi ya kila sehemu yanatumwa huko, sasa na kwa kila badiliko, na vilevile unachotafuta.",
    allRight: "Sawa",
    back: "Tumia seva hii badala yake",
  },
} satisfies Messages<typeof en>;
