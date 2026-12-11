// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Condiviso con Kumbu²",
  goesTo: "Gli elementi condivisi vanno in",
  note: "Nota",
  inbox: "Inbox",
  choose: "Scegli un’altra nota…",
  newNote: "Nuova nota…",
  back: "Indietro",
  name: "Nome",
  folder: "Cartella",
  topLevel: "{{vault}} (livello principale)",
  useName: "Usa questo nome",
  exists: "Esiste già una nota di nome {{name}}.",
  badName: "Questo nome non si può usare: non può essere vuoto, iniziare con un punto, contenere / \\ : * ? \" < > | o caratteri invisibili, essere un nome riservato da Windows (come CON) né superare i 255 byte.",
  empty: "Nessuna nota qui.",
  gone: "Questa nota non c’è più.",
  saveTo: "Salva in {{vault}} › {{note}}",
  retry: "Riprova",
  discard: "Scarta",
  saved: "Salvato in {{vault}} › {{name}}",
  open: "Apri",
  nothing: "Niente da salvare. Condividi testo, un link o un file con Kumbu² da un’altra app: su Android e in Chrome o Edge su un computer, dopo aver installato Kumbu² come app.",
  noVault: "Non c’è nessun vault in cui puoi scrivere per salvarlo.",
  full: "Questa condivisione non è stata conservata: su questo dispositivo possono attendere al massimo {{count}} condivisioni e {{size}} in tutto. Salva o scarta ciò che attende, poi condividila di nuovo.",
} satisfies Messages<typeof en>;
