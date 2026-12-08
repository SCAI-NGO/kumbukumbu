// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Abrindo suas notas…",
  },
  passwordPrompt: {
    title: "Confirme sua senha",
    text: "Faz um tempo que você não digita sua senha neste dispositivo. Digite de novo para continuar.",
    confirm: "Confirmar",
  },
  passwordField: {
    show: "Mostrar senha",
    hide: "Ocultar senha",
    policy: "Pelo menos 12 caracteres, e que não seja uma das senhas mais comuns.",
    weakest: "Usuário e senha são menos seguros que GitHub com chave de acesso; essas opções vêm depois.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Dar 7 dias aos membros</b>: ele fica somente leitura para os membros por 7 dias, para que exportem o que precisarem, e depois é excluído.",
    giveMembers_many: "<b>Dar 7 dias aos membros</b>: cada um fica somente leitura para os membros por 7 dias, para que exportem o que precisarem, e depois é excluído.",
    giveMembers_other: "<b>Dar 7 dias aos membros</b>: cada um fica somente leitura para os membros por 7 dias, para que exportem o que precisarem, e depois é excluído.",
    deleteNow_one: "<b>Excluir agora para todos</b>: ele é excluído na hora, e cada membro é avisado de que o dono o excluiu.",
    deleteNow_many: "<b>Excluir agora para todos</b>: cada um é excluído na hora, e cada membro é avisado de que o dono o excluiu.",
    deleteNow_other: "<b>Excluir agora para todos</b>: cada um é excluído na hora, e cada membro é avisado de que o dono o excluiu.",
  },
  toast: {
    dismiss: "Dispensar",
  },
  sheet: {
    close: "Fechar {{title}}",
  },
  confirmTyped: {
    password: "Sua senha",
    typeWord: "Digite <word>{{word}}</word> para confirmar",
  },
  listFilter: {
    all: "Todos",
    status: "Status",
    showing: "Mostrando {{shown}} de {{total}}",
    showAll: "Mostrar tudo",
    noMatch: "Nada encontrado em {{noun}}.",
  },
  list: {
    search: "Buscar {{things}}",
    filters: "Filtros",
    noMatch: "Nenhum resultado para “{{query}}” em {{things}}.",
    earlier_one: "{{count}} anterior",
    earlier_many: "{{count}} anteriores",
    earlier_other: "{{count}} anteriores",
    pages: "Páginas",
    range: "{{from}}–{{to}} de {{total}}",
    previousPage: "Página anterior",
    nextPage: "Próxima página",
    actions: "Ações",
    actionsFor: "Ações para {{title}}",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "Salve a chave de recuperação primeiro",
    file: "Chave de recuperação do Kumbu²\n\n{{key}}\n\nGuarde-a em um lugar seguro, como um gerenciador de senhas, e não neste dispositivo.\nJunto com seu nome de usuário, ela define uma nova senha e abre suas notas: quem tiver as duas coisas tem acesso à sua conta.\nEla só aparece uma vez: o Kumbu² não consegue mostrá-la de novo.\n",
    lead: "Ela só aparece agora. Se você esquecer sua senha, esta chave é o único caminho de volta para suas notas: ninguém pode redefini-la para você, nem mesmo um administrador.",
    label: "Chave de recuperação",
    download: "Baixar",
    copyAgain: "Copiar de novo",
    copyFailed: "Não foi possível copiar. Selecione a chave e copie manualmente, ou baixe-a.",
    stored: "Guardei minha chave de recuperação em um lugar seguro, como um gerenciador de senhas.",
    first: "Baixe ou copie a chave primeiro.",
    leaveTitle: "Você não salvou sua chave de recuperação",
    leaveText: "Sem ela, esquecer a senha significa perder suas notas. Você não verá esta chave de novo.",
  },
  leave: {
    stay: "Ficar",
    leave: "Sair sem ela",
  },
  appError: {
    pageTitle: "Esta página não carregou",
    loadTitle: "Isto não carregou",
    updated: "O Kumbu² pode ter sido atualizado nesse meio-tempo. Recarregar costuma resolver.",
    reload: "Recarregar",
    openVaults: "Abrir os cofres",
    blockFailed: "Não foi possível mostrar este bloco. O resto da nota está bem, e o modo de escrita mostra o texto do bloco.",
  },
} satisfies Messages<typeof en>;
