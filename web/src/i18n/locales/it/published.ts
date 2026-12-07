// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Pubblicate",
  things: "note pubblicate",
  lead: "Le note dei tuoi vault che chiunque abbia il loro link può leggere, così com’erano quando ne è stata fatta la copia.",
  off: "La pubblicazione è disattivata su questo server, quindi i link non mostrano nulla finché non viene riattivata. Annullare la pubblicazione funziona comunque.",
  empty: "Qui compaiono le note che pubblichi, con i loro link.",
  copyFailed: "Non è stato possibile copiare il link.",
  snapshot: "istantanea {{when}}",
  linked_one: "{{n}} nota collegata",
  linked_many: "{{n}} note collegate",
  linked_other: "{{n}} note collegate",
  by: "da “{{name}}”",
  openNote: "Apri la nota",
  openPublic: "Apri la pagina pubblica",
  compare: "Confronta con la copia",
  unpublish: "Annulla pubblicazione…",
  changed: "Modificata",
  updateCopy: "Aggiorna la copia",
  copyLink: "Copia link",
  autoOn: "si aggiorna automaticamente",
  autoTurnOn: "Aggiorna automaticamente",
  autoOff: "Non aggiornare più automaticamente",
} satisfies Messages<typeof en>;
