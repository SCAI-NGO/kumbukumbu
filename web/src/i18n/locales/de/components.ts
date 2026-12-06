// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Deine Notizen werden geöffnet …",
  },
  passwordPrompt: {
    title: "Passwort bestätigen",
    text: "Du hast dein Passwort auf diesem Gerät eine Weile nicht mehr eingegeben. Gib es erneut ein, um weiterzumachen.",
    confirm: "Bestätigen",
  },
  passwordField: {
    show: "Passwort anzeigen",
    hide: "Passwort verbergen",
    policy: "Mindestens 12 Zeichen und keines der häufigsten Passwörter.",
    weakest: "Benutzername und Passwort sind weniger sicher als GitHub mit einem Passkey; diese kommen später.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Mitgliedern 7 Tage geben</b>: Er bleibt für seine Mitglieder 7 Tage lang schreibgeschützt, damit sie exportieren können, was sie brauchen, und wird dann gelöscht.",
    giveMembers_other: "<b>Mitgliedern 7 Tage geben</b>: Jeder bleibt für seine Mitglieder 7 Tage lang schreibgeschützt, damit sie exportieren können, was sie brauchen, und wird dann gelöscht.",
    deleteNow_one: "<b>Jetzt für alle löschen</b>: Er wird sofort gelöscht, und jedes Mitglied erfährt, dass der Besitzer ihn gelöscht hat.",
    deleteNow_other: "<b>Jetzt für alle löschen</b>: Jeder wird sofort gelöscht, und jedes Mitglied erfährt, dass der Besitzer ihn gelöscht hat.",
  },
  toast: {
    dismiss: "Ausblenden",
  },
  sheet: {
    close: "{{title}} schließen",
  },
  confirmTyped: {
    password: "Dein Passwort",
    typeWord: "Gib <word>{{word}}</word> ein, um zu bestätigen",
  },
  listFilter: {
    all: "Alle",
    status: "Status",
    showing: "{{shown}} von {{total}} angezeigt",
    showAll: "Alle anzeigen",
    noMatch: "Keine {{noun}} gefunden.",
  },
  list: {
    search: "{{things}} durchsuchen",
    filters: "Filter",
    noMatch: "Keine {{things}} passen zu „{{query}}“.",
    earlier_one: "{{count}} früherer",
    earlier_other: "{{count}} frühere",
    pages: "Seiten",
    range: "{{from}}–{{to}} von {{total}}",
    previousPage: "Vorige Seite",
    nextPage: "Nächste Seite",
    actions: "Aktionen",
    actionsFor: "Aktionen für {{title}}",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "Speichere zuerst den Wiederherstellungsschlüssel",
    file: "Kumbu²-Wiederherstellungsschlüssel\n\n{{key}}\n\nBewahre ihn sicher auf, etwa in einem Passwort-Manager, und nicht auf diesem Gerät.\nZusammen mit deinem Benutzernamen setzt er ein neues Passwort und öffnet deine Notizen: Wer beides hat, hat dein Konto.\nEr wird nur einmal angezeigt: Kumbu² kann ihn nicht noch einmal zeigen.\n",
    lead: "Dieser Schlüssel wird nur jetzt angezeigt. Vergisst du dein Passwort, ist er der einzige Weg zurück zu deinen Notizen: Niemand kann es für dich zurücksetzen, auch kein Admin.",
    label: "Wiederherstellungsschlüssel",
    download: "Herunterladen",
    copyAgain: "Erneut kopieren",
    copyFailed: "Das Kopieren hat nicht geklappt. Markiere den Schlüssel und kopiere ihn von Hand, oder lade ihn herunter.",
    stored: "Ich habe meinen Wiederherstellungsschlüssel sicher aufbewahrt, etwa in einem Passwort-Manager.",
    first: "Lade den Schlüssel zuerst herunter oder kopiere ihn.",
    leaveTitle: "Du hast deinen Wiederherstellungsschlüssel nicht gespeichert",
    leaveText: "Ohne ihn sind deine Notizen bei einem vergessenen Passwort verloren. Du wirst diesen Schlüssel nicht noch einmal sehen.",
  },
  leave: {
    stay: "Bleiben",
    leave: "Ohne ihn gehen",
  },
  appError: {
    pageTitle: "Diese Seite wurde nicht geladen",
    loadTitle: "Das wurde nicht geladen",
    updated: "Kumbu² wurde vielleicht inzwischen aktualisiert. Neu laden hilft meistens.",
    reload: "Neu laden",
    openVaults: "Vaults öffnen",
    blockFailed: "Dieser Block konnte nicht angezeigt werden. Der Rest der Notiz ist in Ordnung, und der Schreibmodus zeigt den Text des Blocks.",
  },
} satisfies Messages<typeof en>;
