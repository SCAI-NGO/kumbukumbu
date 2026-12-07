// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Se aplica al instante. Solo se guarda en este dispositivo.",
  language: {
    title: "Idioma",
    label: "Idioma de Kumbu²",
    browser: "Idioma del navegador ({{language}})",
    notes: "Tus notas quedan como las escribiste. Los mensajes del servidor, como los errores, están en inglés.",
  },
  theme: {
    title: "Tema",
    mode: "Modo",
    followSystem: "Seguir al sistema",
    dark: "Oscuro",
    light: "Claro",
    whichSlot: "Qué tema elegir",
    atNight: "De noche",
    byDay: "De día",
    atNightGrid: "Tema de noche",
    byDayGrid: "Tema de día",
    darkGrid: "Temas oscuros",
    lightGrid: "Temas claros",
  },
  textSize: {
    title: "Tamaño del texto",
    zoom: "Interfaz",
    reader: "Modo lectura",
    write: "Modo escritura",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "El veloz murciélago hindú lee al tamaño que elijas aquí.",
    writeSample: "## Modo escritura, en **Markdown**",
    reset: "Volver a los valores predeterminados",
  },
} satisfies Messages<typeof en>;
