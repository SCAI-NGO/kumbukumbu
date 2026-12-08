// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Você", others: "Outras pessoas", agents: "Agentes" },
  chart: {
    legend: "Legenda",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Gravações por dia. As setas do teclado passam de um dia para outro.",
  },
  page: {
    offline: "O gráfico de atividade precisa de conexão com o servidor.",
    intro_one: "Notas e arquivos escritos por dia, no último {{n}} dia. Uma nota conta uma vez para cada período de escrita nela, não importa quantas vezes tenha sido salva.",
    intro_many: "Notas e arquivos escritos por dia, nos últimos {{n}} dias. Uma nota conta uma vez para cada período de escrita nela, não importa quantas vezes tenha sido salva.",
    intro_other: "Notas e arquivos escritos por dia, nos últimos {{n}} dias. Uma nota conta uma vez para cada período de escrita nela, não importa quantas vezes tenha sido salva.",
    vaults: "Cofres",
    allVaults: "Todos os cofres",
    quiet: "Nada foi escrito nesse período. As gravações são contadas a partir do Kumbu² 0.9.0.",
  },
} satisfies Messages<typeof en>;
