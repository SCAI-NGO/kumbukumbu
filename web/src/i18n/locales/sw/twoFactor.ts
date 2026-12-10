// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Msimbo kutoka programu yako ya uthibitishaji",
    signInLabel: "Msimbo kutoka programu yako ya uthibitishaji au msimbo wa kurejesha",
    hint: "Tarakimu sita, kutoka Bitwarden, Aegis, 2FAS au programu inayofanana.",
  },
  stepUp: {
    usePassword: "Tumia nenosiri badala yake",
    useCode: "Tumia msimbo badala yake",
  },
  signIn: {
    lead: "Akaunti yako ina kuingia kwa hatua mbili. Weka msimbo ambao programu yako ya uthibitishaji inaonyesha sasa.",
    submit: "Ingia",
    back: "Rudi",
    removed: "Msimamizi aliondoa kuingia kwako kwa hatua mbili tarehe {{date}}. Kiweke tena katika Mipangilio › Akaunti.",
  },
  forgot: {
    lead: "Akaunti yako ina kuingia kwa hatua mbili: weka msimbo kutoka programu yako ya uthibitishaji, au msimbo wa kurejesha.",
  },
  row: {
    title: "Kuingia kwa hatua mbili",
    off: "Imezimwa. Ikiwashwa, kuingia kunaomba pia msimbo kutoka programu ya uthibitishaji.",
    on: "Imewashwa tangu {{date}}. Misimbo ya kurejesha iliyobaki: {{left}}.",
    setUp: "Weka…",
    newCodes: "Misimbo mipya ya kurejesha…",
    turnOff: "Zima…",
  },
  setup: {
    title: "Weka kuingia kwa hatua mbili",
    scan: "Changanua msimbo huu kwa programu yako ya uthibitishaji (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "Msimbo wa QR wa kuchanganua kwa programu yako ya uthibitishaji",
    manual: "Au andika ufunguo huu kwenye programu",
    copyKey: "Nakili ufunguo",
    confirm: "Weka msimbo ambao programu inaonyesha sasa, kuhakikisha unafanya kazi.",
    turnOn: "Washa",
    busy: "Inaandaa…",
  },
  codes: {
    title: "Misimbo yako ya kurejesha",
    lead: "Kila msimbo unakuingiza mara moja badala ya programu yako ya uthibitishaji, ukipoteza simu yako. Ihifadhi kwenye kidhibiti chako cha manenosiri au uichapishe. Inaonyeshwa sasa tu.",
    label: "Misimbo ya kurejesha",
    download: "Pakua",
    file: "Misimbo ya kurejesha ya Kumbu² kwa kuingia kwa hatua mbili. Kila mmoja unafanya kazi mara moja.\n\n{{codes}}\n",
    stored: "Nimehifadhi misimbo hii",
    first: "Ipakue au uinakili kwanza.",
    lock: "Hifadhi misimbo ya kurejesha kwanza",
    leaveTitle: "Hujahifadhi misimbo yako ya kurejesha",
    leaveText: "Bila hiyo, simu iliyopotea inakufungia nje hadi msimamizi akusaidie. Hutaiona misimbo hii tena.",
  },
  newCodes: {
    title: "Misimbo mipya ya kurejesha",
    text: "Misimbo yako ya zamani ya kurejesha inaacha kufanya kazi, na kumi mipya inaonyeshwa mara moja.",
    make: "Tengeneza misimbo mipya",
  },
  turnOff: {
    title: "Zima kuingia kwa hatua mbili?",
    text: "Kuingia kutaomba nenosiri lako tu. Misimbo yako ya kurejesha inaacha kufanya kazi.",
    action: "Zima",
  },
  required: {
    title: "Weka kuingia kwa hatua mbili",
    lead: "Seva hii inamwomba kila mtu aingie pia kwa msimbo kutoka programu ya uthibitishaji. Kiweke ili uendelee.",
    start: "Weka sasa",
    signOut: "Toka",
    signOutFailed: "Kutoka hakukufaulu. Jaribu tena.",
  },
  admin: {
    column: "Hatua mbili",
    on: "Hatua mbili imewashwa",
    remove: "Ondoa kuingia kwa hatua mbili…",
    removePrimary: "Msimamizi mkuu pekee anaweza kuzima kuingia kwake kwa hatua mbili, katika Mipangilio.",
    removeTitle: "Ondoa kuingia kwa hatua mbili kwa {{name}}?",
    removeText: "Kwa simu iliyopotea bila misimbo ya kurejesha iliyobaki. {{name}} ataingia kwa nenosiri pekee, na ataambiwa hivyo atakapoingia tena.",
    removeAction: "Ondoa",
  },
} satisfies Messages<typeof en>;
