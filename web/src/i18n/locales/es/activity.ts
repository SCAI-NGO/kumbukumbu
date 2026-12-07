// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/activity";

export default {
  series: { you: "Tú", others: "Otras personas", agents: "Agentes" },
  chart: {
    legend: "Leyenda",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Escrituras por día. Las flechas se mueven entre los días.",
  },
  page: {
    offline: "El gráfico de actividad necesita conexión con el servidor.",
    intro_one: "Notas y archivos escritos por día, en {{n}} día. Una nota cuenta una vez por cada tramo de escritura, por muchas veces que se guardara.",
    intro_many: "Notas y archivos escritos por día, en los últimos {{n}} días. Una nota cuenta una vez por cada tramo de escritura, por muchas veces que se guardara.",
    intro_other: "Notas y archivos escritos por día, en los últimos {{n}} días. Una nota cuenta una vez por cada tramo de escritura, por muchas veces que se guardara.",
    vaults: "Bóvedas",
    allVaults: "Todas las bóvedas",
    quiet: "No se ha escrito nada en este tiempo. Las escrituras se cuentan desde Kumbu² 0.9.0.",
  },
} satisfies Messages<typeof en>;
