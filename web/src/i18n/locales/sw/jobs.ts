// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Utafutaji wa kimaana",
    pdfText: "Kusoma PDF",
    driveIndex: "Kuorodhesha diski",
    reEncryption: "Kusimba upya",
    pdfNotes: "Kugeuza PDF kuwa madokezo",
    other: "Kazi ya chinichini",
  },
  section: {
    needs: "Inakuhitaji",
    running: "Inaendelea",
    waiting: "Inasubiri",
    paused: "Imesitishwa",
  },
  reason: {
    failed: "Faili ambazo hazikuweza kuorodheshwa: {{n}}. Zinapatikana kwa maneno yake tu.",
    budget: "Bajeti ya mwezi huu ya utafutaji wa kimaana imeisha. Itaendelea yenyewe tarehe {{date}}; hadi hapo, ambayo hayajaorodheshwa yanapatikana kwa maneno yake.",
    rate: "Inaendelea polepole, kwa kuwa seva hii inaweka kikomo cha tokeni kwa dakika.",
    providerDown: "Modeli ya embedding au mtoa huduma wake hajibu. Itaendelea yenyewe atakapojibu.",
    modelPreparing: "Modeli ya embedding bado inapakiwa. Itaanza yenyewe.",
    sidecarDown: "Kisoma PDF hakijibu. Itaendelea yenyewe kitakapojibu.",
    nextCheck: "Itaendelea diski itakapokaguliwa tena, ndani ya dakika 15.",
    retry: "Jaribio la mwisho limeshindwa. Seva inajaribu tena yenyewe.",
    unauthorised: "Seva ya diski ilikataa nenosiri, kwa hiyo diski hii haikaguliwi tena.",
    outOfSpace: "Nafasi yako ya kuhifadhi imejaa, kwa hiyo sehemu iliyobaki ya diski hii haiorodheshwi.",
    turn: "Inasubiri zamu yake.",
  },
  page: {
    intro: "Kile ambacho seva bado inafanyia maghala yako. Unaweza kuondoka: inaendelea bila wewe.",
    offline: "Nje ya mtandao, ukurasa huu hauwezi kuuliza seva inafanya nini.",
    emptyTitle: "Hakuna kinachoendelea",
    empty: "Madokezo na PDF zako zote zimeorodheshwa.",
    left: "zimebaki {{n}}",
    of: "{{done}} kati ya {{total}}",
    pages: "Ukurasa {{done}} kati ya {{total}}",
    showQueue: "Onyesha foleni",
    showFailed: "Onyesha zipi",
    hide: "Ficha faili",
    now: "sasa",
    more: "na nyingine {{n}}",
    queueEmpty: "Foleni ni tupu.",
    retry: "Jaribu tena",
    driveSettings: "Fungua mipangilio ya diski",
    review: "Kagua rasimu",
    openNote: "Fungua dokezo",
  },
  side: {
    working: "Inafanya kazi chinichini",
    needs_one: "Kazi {{n}} ya chinichini inakuhitaji",
    needs_other: "Kazi {{n}} za chinichini zinakuhitaji",
  },
} satisfies Messages<typeof en>;
