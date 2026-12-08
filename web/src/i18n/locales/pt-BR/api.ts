// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Isso precisa da sua senha, então nada foi feito.",
    unreachable: "Não foi possível acessar o servidor agora. Tente de novo daqui a pouco.",
    unexpected: "Algo deu errado. Tente de novo.",
    server: "Algo deu errado no servidor. Tente de novo daqui a pouco.",
    fault: "Algo deu errado no servidor (falha {{fault}}). Tente de novo; se continuar acontecendo, passe este número de falha para o administrador.",
  },
  storage: {
    free: "Esvazie a lixeira ou peça mais espaço ao administrador.",
    freeWithArchive: "Esvazie a lixeira ou os arquivados, ou peça mais espaço ao administrador.",
    full: "Seu armazenamento está cheio. {{free}}",
    fullOf: "Seu armazenamento está cheio ({{limit}}). {{free}}",
  },
  writer: {
    you: "Você",
    device: "Você no Obsidian ({{device}})",
    agent: "Agente {{writer}}",
    agentOfAnother: "Agente de outro usuário",
    agentOfFormer: "Agente de um ex-membro",
  },
  counts: {
    changed_one: "{{count}} alterado",
    changed_many: "{{count}} alterados",
    changed_other: "{{count}} alterados",
    added_one: "{{count}} adicionado",
    added_many: "{{count}} adicionados",
    added_other: "{{count}} adicionados",
    renamed_one: "{{count}} renomeado",
    renamed_many: "{{count}} renomeados",
    renamed_other: "{{count}} renomeados",
    deleted_one: "{{count}} excluído",
    deleted_many: "{{count}} excluídos",
    deleted_other: "{{count}} excluídos",
    restored_one: "{{count}} restaurado",
    restored_many: "{{count}} restaurados",
    restored_other: "{{count}} restaurados",
    folders_one: "{{count}} pasta",
    folders_many: "{{count}} pastas",
    folders_other: "{{count}} pastas",
  },
  publications: {
    changed: "Algo mudou no cofre: confira a lista de novo.",
  },
  refusal: {
    closing: "{{vault}} é somente leitura: o dono excluiu a conta, e o cofre está sendo encerrado.",
    ownerInactive: "{{vault}} é somente leitura enquanto a conta do dono estiver desativada.",
    readOnly: "Você só pode ler {{vault}}.",
    structural: "Só quem pode fazer a manutenção de {{vault}} pode alterar as colunas do quadro.",
    protected: "{{name}} é somente leitura.",
  },
  protection: {
    readOnly: "Somente leitura",
    byYou: "Somente leitura, por você",
    byOwner: "Somente leitura, pelo proprietário",
    vaultByYou: "{{vault}} é somente leitura, por você",
    vaultByOwner: "{{vault}} é somente leitura, pelo proprietário",
    marked: "Marcado como somente leitura",
    cleared: "Não é mais somente leitura",
    notForAi: {
      label: "Não para IA",
      byYou: "Não para IA, por você: oculto dos seus agentes",
      byYouAll: "Não para IA, por você: oculto de todos os agentes",
      byOwner: "Não para IA, pelo proprietário: oculto de todos os agentes",
      hint: "Ocultar dos agentes: eles não veem nem alteram",
      marked: "Oculto dos agentes",
      cleared: "Os agentes voltam a ver",
    },
  },
  owner: {
    gone: "O dono",
  },
  duplicate: {
    tooMany: "Já existem 99 cópias de {{name}}; renomeie uma e tente de novo.",
  },
} satisfies Messages<typeof en>;
