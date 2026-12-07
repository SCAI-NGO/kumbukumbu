// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Si applica subito. Viene conservato solo su questo dispositivo.",
  language: {
    title: "Lingua",
    label: "Lingua di Kumbu²",
    browser: "Lingua del browser ({{language}})",
    notes: "Le tue note restano come le hai scritte. I messaggi del server, come gli errori, sono in inglese.",
  },
  theme: {
    title: "Tema",
    mode: "Modalità",
    followSystem: "Segui il sistema",
    dark: "Scuro",
    light: "Chiaro",
    whichSlot: "Quale tema scegliere",
    atNight: "Di notte",
    byDay: "Di giorno",
    atNightGrid: "Tema di notte",
    byDayGrid: "Tema di giorno",
    darkGrid: "Temi scuri",
    lightGrid: "Temi chiari",
  },
  textSize: {
    title: "Dimensione del testo",
    zoom: "Interfaccia",
    reader: "Modalità lettura",
    write: "Modalità scrittura",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "La volpe veloce legge alla dimensione che scegli qui.",
    writeSample: "## Modalità scrittura, in **Markdown**",
    reset: "Ripristina i valori predefiniti",
  },
} satisfies Messages<typeof en>;
