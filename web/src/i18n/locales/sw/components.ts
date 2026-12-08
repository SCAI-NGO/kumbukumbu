// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Inafungua madokezo yako…",
  },
  passwordPrompt: {
    title: "Thibitisha nenosiri lako",
    text: "Muda umepita tangu uweke nenosiri lako mara ya mwisho kwenye kifaa hiki. Liweke tena ili uendelee.",
    confirm: "Thibitisha",
  },
  passwordField: {
    show: "Onyesha nenosiri",
    hide: "Ficha nenosiri",
    policy: "Angalau herufi 12, na lisiwe mojawapo ya manenosiri yanayotumika sana.",
    weakest: "Jina la mtumiaji na nenosiri si salama kama GitHub pamoja na ufunguo wa siri (passkey); hivyo vitakuja baadaye.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Wape wanachama siku 7</b>: ghala linabaki la kusoma tu kwa wanachama wake kwa siku 7, ili wahamishe nje wanachohitaji, kisha linafutwa.",
    giveMembers_other: "<b>Wape wanachama siku 7</b>: kila ghala linabaki la kusoma tu kwa wanachama wake kwa siku 7, ili wahamishe nje wanachohitaji, kisha linafutwa.",
    deleteNow_one: "<b>Lifute kwa kila mtu sasa</b>: linafutwa mara moja, na kila mwanachama anaarifiwa kwamba mmiliki amelifuta.",
    deleteNow_other: "<b>Yafute kwa kila mtu sasa</b>: kila ghala linafutwa mara moja, na kila mwanachama anaarifiwa kwamba mmiliki amelifuta.",
  },
  toast: {
    dismiss: "Ondoa",
  },
  sheet: {
    close: "Funga {{title}}",
  },
  confirmTyped: {
    password: "Nenosiri lako",
    typeWord: "Andika <word>{{word}}</word> ili kuthibitisha",
  },
  listFilter: {
    all: "Zote",
    status: "Hali",
    showing: "Inaonyesha {{shown}} kati ya {{total}}",
    showAll: "Onyesha zote",
    noMatch: "Hakuna kinacholingana kati ya {{noun}}.",
  },
  list: {
    search: "Tafuta {{things}}",
    filters: "Vichujio",
    noMatch: "Hakuna kinacholingana na “{{query}}” kati ya {{things}}.",
    earlier_one: "Awali: {{count}}",
    earlier_other: "Awali: {{count}}",
    pages: "Kurasa",
    range: "{{from}}–{{to}} kati ya {{total}}",
    previousPage: "Ukurasa uliotangulia",
    nextPage: "Ukurasa unaofuata",
    actions: "Vitendo",
    actionsFor: "Vitendo vya {{title}}",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "Hifadhi ufunguo wa kurejesha kwanza",
    file: "Ufunguo wa kurejesha wa Kumbu²\n\n{{key}}\n\nUuweke mahali salama, kama kidhibiti cha manenosiri, wala si kwenye kifaa hiki.\nPamoja na jina lako la mtumiaji, unaweka nenosiri jipya na kufungua madokezo yako, kwa hiyo yeyote aliye na vyote viwili anaimiliki akaunti yako.\nUnaonyeshwa mara moja tu: Kumbu² haiwezi kuuonyesha tena.\n",
    lead: "Ufunguo huu unaonyeshwa sasa tu. Ukisahau nenosiri lako, ndiyo njia pekee ya kurudi kwenye madokezo yako: hakuna anayeweza kukuwekea nenosiri upya, hata msimamizi.",
    label: "Ufunguo wa kurejesha",
    download: "Pakua",
    copyAgain: "Nakili tena",
    copyFailed: "Kunakili hakukufanikiwa. Chagua ufunguo na uunakili kwa mkono, au uupakue.",
    stored: "Nimehifadhi ufunguo wangu wa kurejesha mahali salama, kama kidhibiti cha manenosiri.",
    first: "Pakua au nakili ufunguo kwanza.",
    leaveTitle: "Hujahifadhi ufunguo wako wa kurejesha",
    leaveText: "Bila ufunguo huu, ukisahau nenosiri, madokezo yako yatapotea. Hutauona ufunguo huu tena.",
  },
  leave: {
    stay: "Baki",
    leave: "Ondoka bila huo",
  },
  appError: {
    pageTitle: "Ukurasa huu haukupakia",
    loadTitle: "Hiki hakikupakia",
    updated: "Huenda Kumbu² imesasishwa wakati huo. Kupakia upya kwa kawaida husaidia.",
    reload: "Pakia upya",
    openVaults: "Fungua maghala",
    blockFailed: "Kizuizi hiki hakikuweza kuonyeshwa. Sehemu iliyobaki ya dokezo iko sawa, na hali ya kuandika inaonyesha maandishi ya kizuizi.",
  },
} satisfies Messages<typeof en>;
