// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Questa nota va a {{provider}}",
    picture: "Questa immagine va a {{provider}}",
    pdf: "Questo PDF va a {{provider}}",
    dictate: "Ciò che dici va a {{provider}}",
  },
  ai: "Il fornitore riceve ciò su cui lavora un’azione IA: la nota, l’immagine o le pagine del PDF e, dove l’azione ne ha bisogno, le note collegate che scegli e i tuoi glossari. Mai l’intero vault.",
  voice: "Il fornitore riceve il testo che ti viene letto ad alta voce e, quando detti, ciò che dici.",
  terms: "Per quanto tempo {{provider}} lo conserva, e a che scopo, lo stabiliscono le sue condizioni, non Kumbu².",
  once: "Kumbu² chiede una volta per ogni fornitore.",
  notNow: "Non ora",
  notSent: "Non è stato inviato nulla.",
  ownKey: {
    ai: "Con la tua chiave, ciò su cui lavora un’azione IA va a {{provider}}, secondo il contratto che hai con questo fornitore.",
    voice: "Con la tua chiave, il testo letto ad alta voce e ciò che detti vanno a {{provider}}, secondo il contratto che hai con questo fornitore.",
    search: "Con la tua chiave, il testo dei vault per cui la scegli e le tue ricerche in essi vanno a {{provider}}, secondo il contratto che hai con questo fornitore.",
  },
  agents: "Ciò che un agente legge va all’azienda dietro la sua IA, secondo le condizioni che hai con essa. Dagli solo i vault che gli servono.",
  vault: {
    ready: "È pronta una ricerca per significato migliore. Per usarla, il testo di ogni sezione di <em>{{vault}}</em> viene inviato a <em>{{provider}}</em>, ora e a ogni modifica, e così anche ciò che cerchi.",
    keep: "Resta su questo server",
    there: "La ricerca per significato in <em>{{vault}}</em> avviene presso <em>{{provider}}</em>, come è configurato questo server: il testo di ogni sezione viene inviato lì, ora e a ogni modifica, e così anche ciò che cerchi.",
    allRight: "Va bene",
    back: "Usa invece questo server",
  },
} satisfies Messages<typeof en>;
