// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Istantanea del {{when}}",
  loading: "Caricamento…",
  off: "Su questo server non si possono leggere note pubblicate.",
  busy: "Troppi tentativi; aspetta un minuto e riprova.",
  failed: "Non è stato possibile caricare la nota; riprova più tardi.",
  copyFailed: "Copia non riuscita. Seleziona il testo e copialo a mano.",
  contents: "Indice",
  copyMarkdown: "Copia come Markdown",
  aiLink: {
    label: "Link per la tua IA",
    valid: "Valido fino alle {{time}}. Fino ad allora chiunque abbia questo link può leggere questa nota: serve a un’IA per recuperarla, non va pubblicato in una chat.",
    none: "Non è stato possibile creare il link: apri di nuovo il link della nota.",
    failed: "Non è stato possibile creare il link; riprova più tardi.",
  },
  form: {
    label: "Leggi una nota pubblicata",
    enterCode: "Inserisci il codice che hai ricevuto",
    wrong: "Questo codice non apre una nota pubblicata.",
    read: "Leggi",
  },
  password: {
    label: "Password di questa nota",
    enter: "Questa nota chiede una password. Inserisci quella che hai ricevuto.",
    wrong: "Questa password non apre la nota.",
  },
  diagram: {
    tooLarge: "Questo diagramma è troppo grande per essere disegnato qui.",
    draw: "Disegna il diagramma",
    drawing: "Disegno del diagramma…",
    failed: "Impossibile disegnare questo diagramma: {{reason}}",
    unavailable: "Al momento non è possibile disegnare diagrammi.",
    notShown: "non è stato possibile mostrare l’immagine.",
    hideSource: "Nascondi il sorgente",
    showSource: "Mostra il sorgente",
    fit: "Adatta",
    fullSize: "Dimensione reale",
    alt: "Diagramma",
    altOfType: "Diagramma ({{type}})",
  },
} satisfies Messages<typeof en>;
