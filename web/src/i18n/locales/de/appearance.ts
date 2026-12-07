// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Gilt sofort. Nur auf diesem Gerät gespeichert.",
  language: {
    title: "Sprache",
    label: "Sprache von Kumbu²",
    browser: "Sprache des Browsers ({{language}})",
    notes: "Deine Notizen bleiben, wie du sie geschrieben hast. Meldungen des Servers, etwa Fehler, sind auf Englisch.",
  },
  theme: {
    title: "Design",
    mode: "Modus",
    followSystem: "Wie das System",
    dark: "Dunkel",
    light: "Hell",
    whichSlot: "Welches Design gewählt wird",
    atNight: "Nachts",
    byDay: "Tagsüber",
    atNightGrid: "Design für die Nacht",
    byDayGrid: "Design für den Tag",
    darkGrid: "Dunkle Designs",
    lightGrid: "Helle Designs",
  },
  textSize: {
    title: "Schriftgröße",
    zoom: "Oberfläche",
    reader: "Lesemodus",
    write: "Schreibmodus",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Franz jagt im komplett verwahrlosten Taxi quer durch Bayern – in der Größe, die du hier wählst.",
    writeSample: "## Schreibmodus, in **Markdown**",
    reset: "Auf Standard zurücksetzen",
  },
} satisfies Messages<typeof en>;
