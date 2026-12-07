// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Registro de peticiones",
  titleAll: "Registro de peticiones, todas las bóvedas",
  needsConnection: "El registro de peticiones necesita conexión. Vuelve en cuanto vuelvas tú.",
  period: "Periodo",
  days_one: "{{n}} día",
  days_many: "{{n}} días",
  days_other: "{{n}} días",
  loading: "Cargando…",
  none_one: "Ninguna petición en el último día.",
  none_many: "Ninguna petición en los últimos {{n}} días.",
  none_other: "Ninguna petición en los últimos {{n}} días.",
  summaryCaption: "Peticiones por persona, app y origen",
  entriesCaption: "Peticiones, las más recientes primero",
  columns: {
    fetches: "Peticiones",
    person: "Persona",
    app: "App",
    source: "Origen",
    last: "Última",
    time: "Hora",
    status: "Estado",
    size: "Tamaño",
    target: "Destino",
  },
  older: "Mostrar peticiones anteriores",
  urlAsIs: "URL tal como se dio",
  noneCell: "ninguno",
} satisfies Messages<typeof en>;
