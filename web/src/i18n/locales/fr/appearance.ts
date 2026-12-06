// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "S’applique immédiatement. Conservé sur cet appareil uniquement.",
  language: {
    title: "Langue",
    label: "Langue de Kumbu²",
    browser: "Langue du navigateur ({{language}})",
    notes: "Vos notes restent telles que vous les avez écrites. Les messages du serveur, comme les erreurs, sont en anglais.",
  },
  theme: {
    title: "Thème",
    mode: "Mode",
    followSystem: "Comme le système",
    dark: "Sombre",
    light: "Clair",
    whichSlot: "Quel thème choisir",
    atNight: "La nuit",
    byDay: "Le jour",
    atNightGrid: "Thème de nuit",
    byDayGrid: "Thème de jour",
    darkGrid: "Thèmes sombres",
    lightGrid: "Thèmes clairs",
  },
  textSize: {
    title: "Taille du texte",
    zoom: "Interface",
    reader: "Mode lecture",
    write: "Mode écriture",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Portez ce vieux whisky au juge blond qui fume, à la taille choisie ici.",
    writeSample: "## Mode écriture, en **Markdown**",
    reset: "Revenir aux valeurs par défaut",
  },
} satisfies Messages<typeof en>;
