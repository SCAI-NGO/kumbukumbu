// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Codice dalla tua app di autenticazione",
    signInLabel: "Codice dalla tua app di autenticazione o un codice di recupero",
    hint: "Sei cifre, da Bitwarden, Aegis, 2FAS o un'app simile.",
  },
  stepUp: {
    usePassword: "Usa invece la password",
    useCode: "Usa invece un codice",
  },
  signIn: {
    lead: "Il tuo account ha l'accesso a due fattori. Inserisci il codice che la tua app di autenticazione mostra ora.",
    submit: "Accedi",
    back: "Indietro",
    removed: "Un admin ha rimosso il tuo accesso a due fattori il {{date}}. Configuralo di nuovo in Impostazioni › Account.",
  },
  forgot: {
    lead: "Il tuo account ha l'accesso a due fattori: inserisci un codice dalla tua app di autenticazione o un codice di recupero.",
  },
  row: {
    title: "Accesso a due fattori",
    off: "Disattivato. Se attivo, l'accesso chiede anche un codice da un'app di autenticazione.",
    on: "Attivo dal {{date}}. Codici di recupero rimasti: {{left}}.",
    setUp: "Configura…",
    newCodes: "Nuovi codici di recupero…",
    turnOff: "Disattiva…",
  },
  setup: {
    title: "Configura l'accesso a due fattori",
    scan: "Scansiona questo codice con la tua app di autenticazione (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "Codice QR da scansionare con la tua app di autenticazione",
    manual: "Oppure digita questa chiave nell'app",
    copyKey: "Copia la chiave",
    confirm: "Inserisci il codice che l'app mostra ora, per verificare che funzioni.",
    turnOn: "Attiva",
    busy: "Preparazione…",
  },
  codes: {
    title: "I tuoi codici di recupero",
    lead: "Ogni codice ti fa accedere una volta al posto della tua app di autenticazione, se perdi il telefono. Conservali nel tuo gestore di password o stampali. Vengono mostrati solo ora.",
    label: "Codici di recupero",
    download: "Scarica",
    file: "Codici di recupero di Kumbu² per l'accesso a due fattori. Ognuno funziona una volta.\n\n{{codes}}\n",
    stored: "Ho conservato questi codici",
    first: "Prima scaricali o copiali.",
    lock: "Salva prima i codici di recupero",
    leaveTitle: "Non hai salvato i tuoi codici di recupero",
    leaveText: "Senza di loro, un telefono perso ti chiude fuori finché un admin non ti aiuta. Non vedrai più questi codici.",
  },
  newCodes: {
    title: "Nuovi codici di recupero",
    text: "I tuoi vecchi codici di recupero smettono di funzionare, e dieci nuovi vengono mostrati una volta sola.",
    make: "Crea nuovi codici",
  },
  turnOff: {
    title: "Disattivare l'accesso a due fattori?",
    text: "L'accesso chiederà solo la tua password. I tuoi codici di recupero smettono di funzionare.",
    action: "Disattiva",
  },
  required: {
    title: "Configura l'accesso a due fattori",
    lead: "Questo server chiede a tutti di accedere anche con un codice da un'app di autenticazione. Configuralo per continuare.",
    start: "Configura ora",
    signOut: "Esci",
    signOutFailed: "L'uscita non è riuscita. Riprova.",
  },
  admin: {
    column: "Due fattori",
    on: "Due fattori attivo",
    remove: "Rimuovi l'accesso a due fattori…",
    removePrimary: "Solo l'amministratore principale può disattivare il proprio accesso a due fattori, nelle Impostazioni.",
    removeTitle: "Rimuovere l'accesso a due fattori di {{name}}?",
    removeText: "Per un telefono perso senza codici di recupero rimasti. {{name}} accede poi con la sola password, e lo saprà al prossimo accesso.",
    removeAction: "Rimuovi",
  },
} satisfies Messages<typeof en>;
