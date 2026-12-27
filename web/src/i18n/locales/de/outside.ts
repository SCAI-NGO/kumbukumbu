// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Diese Notiz geht an {{provider}}",
    picture: "Dieses Bild geht an {{provider}}",
    pdf: "Dieses PDF geht an {{provider}}",
    dictate: "Was du sagst, geht an {{provider}}",
  },
  ai: "Der Anbieter bekommt, woran eine KI-Aktion arbeitet: die Notiz, das Bild oder die Seiten des PDFs, und wo eine Aktion sie braucht, die verlinkten Notizen, die du auswählst, und deine Glossare. Nie den ganzen Vault.",
  voice: "Der Anbieter bekommt den Text, der dir vorgelesen wird, und beim Diktieren, was du sagst.",
  terms: "Wie lange {{provider}} das behält und wofür, bestimmen dessen Bedingungen, nicht Kumbu².",
  once: "Kumbu² fragt einmal pro Anbieter.",
  notNow: "Jetzt nicht",
  notSent: "Es wurde nichts gesendet.",
  ownKey: {
    ai: "Mit deinem Schlüssel geht das, woran eine KI-Aktion arbeitet, an {{provider}}, unter dem Vertrag, den du dort hast.",
    voice: "Mit deinem Schlüssel gehen der vorgelesene Text und was du diktierst an {{provider}}, unter dem Vertrag, den du dort hast.",
    search: "Mit deinem Schlüssel gehen der Text der Vaults, für die du ihn wählst, und deine Suchen darin an {{provider}}, unter dem Vertrag, den du dort hast.",
  },
  agents: "Was ein Agent liest, geht an die Firma hinter seiner KI, unter den Bedingungen, die du mit ihr hast. Gib ihm nur die Vaults, die er braucht.",
  vault: {
    ready: "Eine bessere Suche nach Bedeutung steht bereit. Dafür wird der Text jedes Abschnitts in <em>{{vault}}</em> an <em>{{provider}}</em> gesendet, jetzt und bei jeder Änderung, und ebenso, wonach du suchst.",
    keep: "Auf diesem Server lassen",
    there: "Die Suche nach Bedeutung in <em>{{vault}}</em> läuft bei <em>{{provider}}</em>, so ist dieser Server eingerichtet: Der Text jedes Abschnitts wird dorthin gesendet, jetzt und bei jeder Änderung, und ebenso, wonach du suchst.",
    allRight: "In Ordnung",
    back: "Lieber diesen Server verwenden",
  },
} satisfies Messages<typeof en>;
