// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Tarefas",
    things: "tarefas",
    loading: "Lendo suas tarefas…",
    needsConnection: "Suas tarefas são lidas no servidor. Elas aparecem de novo assim que você estiver on-line.",
    empty: "Nenhuma tarefa aberta. Toda linha como “- [ ] Ligar para o banco” numa nota aparece aqui.",
    emptyVault: "Nenhuma tarefa aberta em {{vault}}.",
    vaults: "Cofres",
    allVaults: "Todos os cofres",
    noDate_one: "Sem data · {{count}}",
    noDate_many: "Sem data · {{count}}",
    noDate_other: "Sem data · {{count}}",
    ticked: "Feita: {{title}}",
  },
  groups: { overdue: "Atrasadas", today: "Hoje", week: "Próximos 7 dias", later: "Depois", noDate: "Sem data" },
  meta: {
    due: "vence {{day}}",
    scheduled: "agendada para {{day}}",
    starts: "começa {{day}}",
    repeats: "repete {{rule}}",
    priority: { highest: "prioridade máxima", high: "prioridade alta", medium: "prioridade média", low: "prioridade baixa", lowest: "prioridade mínima" },
  },
  day: { label: "Tarefas" },
  whatsOn: { title: "Tarefas", all: "Todas as tarefas" },
} satisfies Messages<typeof en>;
