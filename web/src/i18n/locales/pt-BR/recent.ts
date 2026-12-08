// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Alterações recentes",
  vaults: "Cofres",
  allVaults: "Todos os cofres",
  changes: "Alterações",
  things: "alterações",
  empty: "Nada mudou aqui ultimamente.",
  loading: "Carregando…",
  findByFlag: "Filtrar por sinalizador",
  clear: "Limpar",
  groups: {
    today: "Hoje",
    yesterday: "Ontem",
    lastWeek: "Semana passada",
    lastMonth: "Mês passado",
    older: "Mais antigas",
  },
} satisfies Messages<typeof en>;
