// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Serve la tua password, quindi non è stato fatto nulla.",
    unreachable: "Al momento il server non è raggiungibile. Riprova tra poco.",
    unexpected: "Qualcosa è andato storto. Riprova.",
    server: "Qualcosa è andato storto sul server. Riprova tra un momento.",
    fault: "Qualcosa è andato storto sul server (errore {{fault}}). Riprova; se succede ancora, comunica questo numero di errore al tuo amministratore.",
  },
  storage: {
    free: "Svuota il cestino o chiedi più spazio al tuo amministratore.",
    freeWithArchive: "Svuota il cestino o l’archivio, oppure chiedi più spazio al tuo amministratore.",
    full: "Il tuo spazio di archiviazione è pieno. {{free}}",
    fullOf: "Il tuo spazio di archiviazione è pieno ({{limit}}). {{free}}",
  },
  writer: {
    you: "Tu",
    device: "Tu in Obsidian ({{device}})",
    agent: "Agente {{writer}}",
    agentOfAnother: "Agente di un altro utente",
    agentOfFormer: "Agente di un ex membro",
  },
  counts: {
    changed_one: "{{count}} modificato",
    changed_many: "{{count}} modificati",
    changed_other: "{{count}} modificati",
    added_one: "{{count}} aggiunto",
    added_many: "{{count}} aggiunti",
    added_other: "{{count}} aggiunti",
    renamed_one: "{{count}} rinominato",
    renamed_many: "{{count}} rinominati",
    renamed_other: "{{count}} rinominati",
    deleted_one: "{{count}} eliminato",
    deleted_many: "{{count}} eliminati",
    deleted_other: "{{count}} eliminati",
    restored_one: "{{count}} ripristinato",
    restored_many: "{{count}} ripristinati",
    restored_other: "{{count}} ripristinati",
    folders_one: "{{count}} cartella",
    folders_many: "{{count}} cartelle",
    folders_other: "{{count}} cartelle",
  },
  publications: {
    changed: "Qualcosa è cambiato nel vault: controlla di nuovo l’elenco.",
  },
  refusal: {
    closing: "{{vault}} è di sola lettura: il proprietario ha eliminato il suo account e il vault sta per chiudere.",
    ownerInactive: "{{vault}} è di sola lettura finché l’account del proprietario è disattivato.",
    readOnly: "Puoi solo leggere {{vault}}.",
    structural: "Solo chi può gestire {{vault}} può cambiare le colonne della sua bacheca.",
    protected: "{{name}} è in sola lettura.",
  },
  protection: {
    readOnly: "Sola lettura",
    byYou: "Sola lettura, da te",
    byOwner: "Sola lettura, dal proprietario",
    vaultByYou: "{{vault}} è in sola lettura, da te",
    vaultByOwner: "{{vault}} è in sola lettura, dal proprietario",
    marked: "Contrassegnato come sola lettura",
    cleared: "Non più in sola lettura",
    notForAi: {
      label: "Non per l’IA",
      byYou: "Non per l’IA, da te: nascosto ai tuoi agenti",
      byYouAll: "Non per l’IA, da te: nascosto a tutti gli agenti",
      byOwner: "Non per l’IA, dal proprietario: nascosto a tutti gli agenti",
      hint: "Nascondi agli agenti: non lo vedono né lo modificano",
      marked: "Nascosto agli agenti",
      cleared: "Gli agenti lo vedono di nuovo",
    },
  },
  owner: {
    gone: "Il proprietario",
  },
  duplicate: {
    tooMany: "Esistono già 99 copie di {{name}}; rinominane una e riprova.",
  },
} satisfies Messages<typeof en>;
