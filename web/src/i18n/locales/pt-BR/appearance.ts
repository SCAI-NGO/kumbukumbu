// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/appearance";

export default {
  thisDevice: "Vale na hora. Fica salvo só neste dispositivo.",
  language: {
    title: "Idioma",
    label: "Idioma do Kumbu²",
    browser: "Idioma do navegador ({{language}})",
    notes: "Suas notas ficam como você as escreveu. Mensagens do servidor, como erros, aparecem em inglês.",
  },
  theme: {
    title: "Tema",
    mode: "Modo",
    followSystem: "Seguir o sistema",
    dark: "Escuro",
    light: "Claro",
    whichSlot: "Qual tema escolher",
    atNight: "À noite",
    byDay: "De dia",
    atNightGrid: "Tema à noite",
    byDayGrid: "Tema de dia",
    darkGrid: "Temas escuros",
    lightGrid: "Temas claros",
  },
  textSize: {
    title: "Tamanho do texto",
    zoom: "Interface",
    reader: "Modo de leitura",
    write: "Modo de escrita",
    percent: "{{value}} %",
    pixels: "{{value}} px",
    readerSample: "Jovem craque belga prediz lucro em xadrez com fama — no tamanho que você escolher aqui.",
    writeSample: "## Modo de escrita, em **Markdown**",
    reset: "Voltar ao padrão",
  },
} satisfies Messages<typeof en>;
