// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Ricerca semantica",
    pdfText: "Lettura dei PDF",
    driveIndex: "Indicizzazione di un’unità",
    reEncryption: "Nuova cifratura",
    pdfNotes: "Da PDF a note",
    other: "Un’attività in background",
  },
  section: {
    needs: "Richiede il tuo intervento",
    running: "In corso",
    waiting: "In attesa",
    paused: "In pausa",
  },
  reason: {
    failed: "File che non è stato possibile indicizzare: {{n}}. Si trovano solo con le loro parole.",
    budget: "Il budget di questo mese per la ricerca semantica è esaurito. Riprende da sola il {{date}}; fino ad allora, ciò che non è ancora indicizzato si trova con le sue parole.",
    rate: "Procede lentamente, perché questo server limita i token al minuto.",
    providerDown: "Il modello di embedding o il suo fornitore non risponde. Riprende da sola appena risponde.",
    modelPreparing: "Il modello di embedding si sta ancora caricando. Inizia da sola.",
    sidecarDown: "Il lettore di PDF non risponde. Riprende da sola appena risponde.",
    nextCheck: "Riprende al prossimo controllo dell’unità, entro 15 minuti.",
    retry: "L’ultimo tentativo non è riuscito. Il server riprova da solo.",
    unauthorised: "Il server dell’unità ha rifiutato la password, quindi questa unità non viene più controllata.",
    outOfSpace: "Il tuo spazio di archiviazione è pieno, quindi il resto di questa unità non viene indicizzato.",
    turn: "Aspetta il suo turno.",
  },
  page: {
    intro: "Quello che il server sta ancora facendo per i tuoi vault. Puoi andare: continua senza di te.",
    offline: "Offline, questa pagina non può chiedere al server che cosa sta facendo.",
    emptyTitle: "Non c’è nulla in corso",
    empty: "Tutte le tue note e i tuoi PDF sono indicizzati.",
    left: "ne restano {{n}}",
    of: "{{done}} di {{total}}",
    pages: "Pagina {{done}} di {{total}}",
    showQueue: "Mostra la coda",
    showFailed: "Mostra quali",
    hide: "Nascondi i file",
    now: "ora",
    more: "e altri {{n}}",
    queueEmpty: "La coda è vuota.",
    retry: "Riprova",
    driveSettings: "Apri le impostazioni dell’unità",
    review: "Rivedi la bozza",
    openNote: "Apri la nota",
  },
  side: {
    working: "Al lavoro in background",
    needs_one: "{{n}} attività in background richiede il tuo intervento",
    needs_many: "{{n}} attività in background richiedono il tuo intervento",
    needs_other: "{{n}} attività in background richiedono il tuo intervento",
  },
} satisfies Messages<typeof en>;
