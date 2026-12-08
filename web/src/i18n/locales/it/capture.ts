// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Condiviso con Kumbu²",
  goesTo: "Gli elementi condivisi vanno in",
  save: "Salva in {{vault}}",
  retry: "Riprova",
  discard: "Scarta",
  saved: "Salvato in {{vault}} › {{name}}",
  open: "Apri",
  nothing: "Niente da salvare. Condividi testo, un link o un file con Kumbu² da un’altra app: su Android e in Chrome o Edge su un computer, dopo aver installato Kumbu² come app.",
  noVault: "Non c’è nessun vault in cui puoi scrivere per salvarlo.",
} satisfies Messages<typeof en>;
