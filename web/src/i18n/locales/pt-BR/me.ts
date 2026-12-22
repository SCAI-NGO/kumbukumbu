// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Eu", whatsOn: "Agenda", tasks: "Tarefas", published: "Publicadas", callouts: "Callouts", proposals: "Alterações de agentes", accessHistory: "Histórico de acesso", activity: "Atividade", jobs: "Tarefas em segundo plano" },
  access: {
    noLongerShared: "Não está mais compartilhado com você",
    vaults: "Cofres",
    allVaults: "Todos os cofres",
    titleAll: "Histórico de acesso",
    title: "Acesso",
    things: "eventos",
    empty: "Quem entra, sai ou muda de papel em {{vault}} aparece aqui.",
    emptyAll: "Quem entra, sai ou muda de papel em um cofre compartilhado aparece aqui.",
  },
} satisfies Messages<typeof en>;
