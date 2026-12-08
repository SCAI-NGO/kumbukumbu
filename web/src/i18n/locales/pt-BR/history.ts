// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/history";

export default {
  title: "Histórico · {{vault}}",
  needsConnection: "O histórico precisa de conexão. Volta assim que você estiver on-line.",
  tabs: {
    changes: "Alterações",
    activity: "Atividade",
    checkpoints: "Pontos de controle",
    trash: "Lixeira",
    access: "Acesso",
    fetchLog: "Registro de requisições",
  },
  changes: {
    loading: "Carregando…",
    things: "alterações",
    empty: "Nada mudou aqui ultimamente.",
  },
  trash: {
    files_one: "{{n}} arquivo",
    files_many: "{{n}} arquivos",
    files_other: "{{n}} arquivos",
    removed: "removido {{ago}} por {{by}}",
    goneForGood: "excluído de vez {{ago}}",
    restore: "Restaurar",
    deleteOne: "Excluir {{name}} permanentemente…",
    lead_one: "Fica guardado por {{n}} dia e depois some de vez. Restaurar devolve o item ao lugar onde estava.",
    lead_many: "Fica guardado por {{n}} dias e depois some de vez. Restaurar devolve o item ao lugar onde estava.",
    lead_other: "Fica guardado por {{n}} dias e depois some de vez. Restaurar devolve o item ao lugar onde estava.",
    restored: "Restaurado",
    restoredTo: "<name>{{name}}</name> restaurado em {{place}}.",
    loading: "Carregando a lixeira…",
    things: "arquivos removidos",
    empty: "A lixeira está vazia.",
    emptyButton: "Esvaziar lixeira…",
    deleteQuestion: "Excluir {{name}} permanentemente?",
    emptyQuestion: "Esvaziar a lixeira de {{vault}}?",
    deleteText: "Ele some de vez agora, e não quando acabar o tempo na lixeira. O histórico vai junto. Não dá para desfazer.",
    emptyText_one: "O {{n}} item da lixeira some de vez agora, e o histórico vai junto. Não dá para desfazer.",
    emptyText_many: "Todos os {{n}} itens da lixeira somem de vez agora, e o histórico deles vai junto. Não dá para desfazer.",
    emptyText_other: "Todos os {{n}} itens da lixeira somem de vez agora, e o histórico deles vai junto. Não dá para desfazer.",
    deletePermanently: "Excluir permanentemente",
    emptyAction: "Esvaziar lixeira",
  },
} satisfies Messages<typeof en>;
