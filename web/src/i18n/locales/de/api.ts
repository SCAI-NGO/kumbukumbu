// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Dafür ist dein Passwort nötig, deshalb wurde nichts getan.",
    unreachable: "Der Server ist gerade nicht erreichbar. Versuch es gleich noch einmal.",
    unexpected: "Etwas ist schiefgelaufen. Versuch es noch einmal.",
    server: "Auf dem Server ist etwas schiefgegangen. Versuch es gleich noch einmal.",
    fault: "Auf dem Server ist etwas schiefgegangen (Fehler {{fault}}). Versuch es noch einmal; passiert es wieder, nenn deinem Admin diese Fehlernummer.",
  },
  storage: {
    free: "Leere den Papierkorb oder bitte deinen Admin um mehr.",
    freeWithArchive: "Leere den Papierkorb oder das Archiv, oder bitte deinen Admin um mehr.",
    full: "Dein Speicher ist voll. {{free}}",
    fullOf: "Dein Speicher ist voll ({{limit}}). {{free}}",
  },
  writer: {
    you: "Du",
    device: "Du in Obsidian ({{device}})",
    agent: "Agent {{writer}}",
    agentOfAnother: "Agent einer anderen Person",
    agentOfFormer: "Agent eines früheren Mitglieds",
  },
  counts: {
    changed_one: "{{count}} geändert",
    changed_other: "{{count}} geändert",
    added_one: "{{count}} hinzugefügt",
    added_other: "{{count}} hinzugefügt",
    renamed_one: "{{count}} umbenannt",
    renamed_other: "{{count}} umbenannt",
    deleted_one: "{{count}} gelöscht",
    deleted_other: "{{count}} gelöscht",
    restored_one: "{{count}} wiederhergestellt",
    restored_other: "{{count}} wiederhergestellt",
    folders_one: "{{count}} Ordner",
    folders_other: "{{count}} Ordner",
  },
  publications: {
    changed: "Im Vault hat sich etwas geändert: Prüf die Liste noch einmal.",
  },
  refusal: {
    closing: "{{vault}} ist schreibgeschützt: Sein Besitzer hat sein Konto gelöscht, und der Vault wird geschlossen.",
    ownerInactive: "{{vault}} ist schreibgeschützt, solange das Konto seines Besitzers deaktiviert ist.",
    readOnly: "Du kannst {{vault}} nur lesen.",
    structural: "Nur wer {{vault}} verwalten darf, kann die Spalten seines Boards ändern.",
    protected: "{{name}} ist schreibgeschützt.",
  },
  protection: {
    readOnly: "Schreibgeschützt",
    byYou: "Schreibgeschützt, von dir",
    byOwner: "Schreibgeschützt, von seinem Besitzer",
    vaultByYou: "{{vault}} ist schreibgeschützt, von dir",
    vaultByOwner: "{{vault}} ist schreibgeschützt, von seinem Besitzer",
    marked: "Als schreibgeschützt markiert",
    cleared: "Nicht mehr schreibgeschützt",
    notForAi: {
      label: "Nicht für KI",
      byYou: "Nicht für KI, von dir: vor deinen Agenten verborgen",
      byYouAll: "Nicht für KI, von dir: vor allen Agenten verborgen",
      byOwner: "Nicht für KI, von seinem Besitzer: vor allen Agenten verborgen",
      hint: "Vor Agenten verbergen: Sie sehen und ändern es nicht",
      marked: "Vor Agenten verborgen",
      cleared: "Agenten sehen es wieder",
    },
  },
  owner: {
    gone: "Der Besitzer",
  },
  duplicate: {
    tooMany: "Es gibt schon 99 Kopien von {{name}}; benenne eine um und versuch es noch einmal.",
  },
} satisfies Messages<typeof en>;
