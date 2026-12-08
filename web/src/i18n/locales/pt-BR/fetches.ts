// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/fetches";

export default {
  title: "Registro de requisições",
  titleAll: "Registro de requisições, todos os cofres",
  needsConnection: "O registro de requisições precisa de conexão. Volta assim que você estiver on-line.",
  period: "Período",
  days_one: "{{n}} dia",
  days_many: "{{n}} dias",
  days_other: "{{n}} dias",
  loading: "Carregando…",
  none_one: "Nenhuma requisição no último dia.",
  none_many: "Nenhuma requisição nos últimos {{n}} dias.",
  none_other: "Nenhuma requisição nos últimos {{n}} dias.",
  summaryCaption: "Requisições por pessoa, app e fonte",
  entriesCaption: "Requisições, das mais recentes para as mais antigas",
  columns: {
    fetches: "Requisições",
    person: "Pessoa",
    app: "App",
    source: "Fonte",
    last: "Última",
    time: "Hora",
    status: "Status",
    size: "Tamanho",
    target: "Destino",
  },
  older: "Mostrar requisições mais antigas",
  urlAsIs: "URL informada como está",
  noneCell: "nenhum",
} satisfies Messages<typeof en>;
