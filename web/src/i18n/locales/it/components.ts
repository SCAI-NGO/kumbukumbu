// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Apertura delle tue note…",
  },
  passwordPrompt: {
    title: "Conferma la tua password",
    text: "È passato un po’ da quando hai inserito la password su questo dispositivo. Inseriscila di nuovo per continuare.",
    confirm: "Conferma",
  },
  passwordField: {
    show: "Mostra la password",
    hide: "Nascondi la password",
    policy: "Almeno 12 caratteri, e non una delle password più comuni.",
    weakest: "Nome utente e password sono meno sicuri di GitHub con una passkey; quelli arriveranno più avanti.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Concedi 7 giorni ai membri</b>: resta in sola lettura per i suoi membri per 7 giorni, così possono esportare ciò che serve loro, e poi viene eliminato.",
    giveMembers_many: "<b>Concedi 7 giorni ai membri</b>: ciascuno resta in sola lettura per i suoi membri per 7 giorni, così possono esportare ciò che serve loro, e poi viene eliminato.",
    giveMembers_other: "<b>Concedi 7 giorni ai membri</b>: ciascuno resta in sola lettura per i suoi membri per 7 giorni, così possono esportare ciò che serve loro, e poi viene eliminato.",
    deleteNow_one: "<b>Eliminalo subito per tutti</b>: viene eliminato immediatamente, e ogni membro viene informato che il proprietario l’ha eliminato.",
    deleteNow_many: "<b>Eliminali subito per tutti</b>: ciascuno viene eliminato immediatamente, e ogni membro viene informato che il proprietario l’ha eliminato.",
    deleteNow_other: "<b>Eliminali subito per tutti</b>: ciascuno viene eliminato immediatamente, e ogni membro viene informato che il proprietario l’ha eliminato.",
  },
  toast: {
    dismiss: "Ignora",
  },
  sheet: {
    close: "Chiudi {{title}}",
  },
  confirmTyped: {
    password: "La tua password",
    typeWord: "Digita <word>{{word}}</word> per confermare",
  },
  listFilter: {
    all: "Tutti",
    status: "Stato",
    showing: "{{shown}} di {{total}}",
    showAll: "Mostra tutti",
    noMatch: "{{noun}}: nessuna corrispondenza.",
  },
  list: {
    search: "Cerca {{things}}",
    filters: "Filtri",
    noMatch: "{{things}}: nessuna corrispondenza per “{{query}}”.",
    earlier_one: "{{count}} precedente",
    earlier_many: "{{count}} precedenti",
    earlier_other: "{{count}} precedenti",
    pages: "Pagine",
    range: "{{from}}–{{to}} di {{total}}",
    previousPage: "Pagina precedente",
    nextPage: "Pagina successiva",
    actions: "Azioni",
    actionsFor: "Azioni per {{title}}",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "Salva prima la chiave di recupero",
    file: "Chiave di recupero di Kumbu²\n\n{{key}}\n\nConservala in un posto sicuro, come un gestore di password, e non su questo dispositivo.\nInsieme al tuo nome utente imposta una nuova password e apre le tue note, quindi chi possiede entrambi ha il tuo account.\nViene mostrata una sola volta: Kumbu² non può mostrarla di nuovo.\n",
    lead: "Viene mostrata solo adesso. Se dimentichi la password, questa chiave è l’unico modo per tornare alle tue note: nessuno può reimpostarla per te, nemmeno un amministratore.",
    label: "Chiave di recupero",
    download: "Scarica",
    copyAgain: "Copia di nuovo",
    copyFailed: "La copia non è riuscita. Seleziona la chiave e copiala a mano, oppure scaricala.",
    stored: "Ho conservato la mia chiave di recupero in un posto sicuro, come un gestore di password.",
    first: "Prima scarica o copia la chiave.",
    leaveTitle: "Non hai salvato la tua chiave di recupero",
    leaveText: "Senza di essa, una password dimenticata significa perdere le tue note. Non vedrai più questa chiave.",
  },
  leave: {
    stay: "Resta",
    leave: "Esci senza salvarla",
  },
  appError: {
    pageTitle: "Questa pagina non si è caricata",
    loadTitle: "Il caricamento non è riuscito",
    updated: "Nel frattempo Kumbu² potrebbe essere stato aggiornato. Di solito ricaricare aiuta.",
    reload: "Ricarica",
    openVaults: "Apri i vault",
    blockFailed: "Non è stato possibile mostrare questo blocco. Il resto della nota è a posto, e la modalità scrittura mostra il testo del blocco.",
  },
} satisfies Messages<typeof en>;
