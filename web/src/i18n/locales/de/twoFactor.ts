// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Code aus deiner Authenticator-App",
    signInLabel: "Code aus deiner Authenticator-App oder ein Wiederherstellungscode",
    hint: "Sechs Ziffern, aus Bitwarden, Aegis, 2FAS oder einer ähnlichen App.",
  },
  stepUp: {
    usePassword: "Stattdessen Passwort verwenden",
    useCode: "Stattdessen einen Code verwenden",
  },
  signIn: {
    lead: "Dein Konto hat eine Zwei-Faktor-Anmeldung. Gib den Code ein, den deine Authenticator-App gerade zeigt.",
    submit: "Anmelden",
    back: "Zurück",
    removed: "Ein Admin hat deine Zwei-Faktor-Anmeldung am {{date}} entfernt. Richte sie unter Einstellungen › Konto wieder ein.",
  },
  forgot: {
    lead: "Dein Konto hat eine Zwei-Faktor-Anmeldung: Gib einen Code aus deiner Authenticator-App oder einen Wiederherstellungscode ein.",
  },
  row: {
    title: "Zwei-Faktor-Anmeldung",
    off: "Aus. Ist sie an, fragt die Anmeldung auch nach einem Code aus einer Authenticator-App.",
    on: "An seit {{date}}. Übrige Wiederherstellungscodes: {{left}}.",
    setUp: "Einrichten…",
    newCodes: "Neue Wiederherstellungscodes…",
    turnOff: "Ausschalten…",
  },
  setup: {
    title: "Zwei-Faktor-Anmeldung einrichten",
    scan: "Scanne diesen Code mit deiner Authenticator-App (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "QR-Code zum Scannen mit deiner Authenticator-App",
    manual: "Oder tippe diesen Schlüssel in die App",
    copyKey: "Schlüssel kopieren",
    confirm: "Gib den Code ein, den die App gerade zeigt, um zu prüfen, dass es klappt.",
    turnOn: "Einschalten",
    busy: "Wird vorbereitet…",
  },
  codes: {
    title: "Deine Wiederherstellungscodes",
    lead: "Jeder Code meldet dich einmal anstelle deiner Authenticator-App an, falls du dein Handy verlierst. Bewahre sie in deinem Passwortmanager auf oder drucke sie aus. Sie werden nur jetzt angezeigt.",
    label: "Wiederherstellungscodes",
    download: "Herunterladen",
    file: "Kumbu²-Wiederherstellungscodes für die Zwei-Faktor-Anmeldung. Jeder funktioniert einmal.\n\n{{codes}}\n",
    stored: "Ich habe diese Codes gespeichert",
    first: "Lade sie zuerst herunter oder kopiere sie.",
    lock: "Speichere zuerst die Wiederherstellungscodes",
    leaveTitle: "Du hast deine Wiederherstellungscodes nicht gespeichert",
    leaveText: "Ohne sie sperrt dich ein verlorenes Handy aus, bis ein Admin hilft. Du siehst diese Codes nicht wieder.",
  },
  newCodes: {
    title: "Neue Wiederherstellungscodes",
    text: "Deine alten Wiederherstellungscodes funktionieren nicht mehr, und zehn neue werden einmal angezeigt.",
    make: "Neue Codes erstellen",
  },
  turnOff: {
    title: "Zwei-Faktor-Anmeldung ausschalten?",
    text: "Die Anmeldung fragt dann nur noch nach deinem Passwort. Deine Wiederherstellungscodes funktionieren nicht mehr.",
    action: "Ausschalten",
  },
  required: {
    title: "Zwei-Faktor-Anmeldung einrichten",
    lead: "Dieser Server verlangt von allen, sich auch mit einem Code aus einer Authenticator-App anzumelden. Richte sie ein, um weiterzumachen.",
    start: "Jetzt einrichten",
    signOut: "Abmelden",
    signOutFailed: "Das Abmelden hat nicht geklappt. Versuch es noch einmal.",
  },
  admin: {
    column: "Zwei-Faktor",
    on: "Zwei-Faktor an",
    remove: "Zwei-Faktor-Anmeldung entfernen…",
    removePrimary: "Nur der Haupt-Admin kann die eigene Zwei-Faktor-Anmeldung ausschalten, in den Einstellungen.",
    removeTitle: "Zwei-Faktor-Anmeldung von {{name}} entfernen?",
    removeText: "Für ein verlorenes Handy ohne übrige Wiederherstellungscodes. {{name}} meldet sich dann nur mit dem Passwort an und erfährt es bei der nächsten Anmeldung.",
    removeAction: "Entfernen",
  },
} satisfies Messages<typeof en>;
