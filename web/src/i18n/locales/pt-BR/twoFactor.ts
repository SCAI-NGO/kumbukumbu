// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Código do seu app autenticador",
    signInLabel: "Código do seu app autenticador ou um código de recuperação",
    hint: "Seis dígitos, do Bitwarden, Aegis, 2FAS ou um app parecido.",
  },
  stepUp: {
    usePassword: "Usar a senha",
    useCode: "Usar um código",
  },
  signIn: {
    lead: "Sua conta tem login em duas etapas. Digite o código que seu app autenticador mostra agora.",
    submit: "Entrar",
    back: "Voltar",
    removed: "Um admin removeu seu login em duas etapas em {{date}}. Configure de novo em Configurações › Conta.",
  },
  forgot: {
    lead: "Sua conta tem login em duas etapas: digite um código do seu app autenticador ou um código de recuperação.",
  },
  row: {
    title: "Login em duas etapas",
    off: "Desativado. Ativado, o login também pede um código de um app autenticador.",
    on: "Ativado desde {{date}}. Códigos de recuperação restantes: {{left}}.",
    setUp: "Configurar…",
    newCodes: "Novos códigos de recuperação…",
    turnOff: "Desativar…",
  },
  setup: {
    title: "Configurar o login em duas etapas",
    scan: "Escaneie este código com seu app autenticador (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "Código QR para escanear com seu app autenticador",
    manual: "Ou digite esta chave no app",
    copyKey: "Copiar a chave",
    confirm: "Digite o código que o app mostra agora, para conferir que funciona.",
    turnOn: "Ativar",
    busy: "Preparando…",
  },
  codes: {
    title: "Seus códigos de recuperação",
    lead: "Cada código faz seu login uma vez no lugar do app autenticador, caso você perca o celular. Guarde-os no seu gerenciador de senhas ou imprima. Eles só aparecem agora.",
    label: "Códigos de recuperação",
    download: "Baixar",
    file: "Códigos de recuperação do Kumbu² para o login em duas etapas. Cada um funciona uma vez.\n\n{{codes}}\n",
    stored: "Guardei estes códigos",
    first: "Baixe ou copie os códigos primeiro.",
    lock: "Salve os códigos de recuperação primeiro",
    leaveTitle: "Você não salvou seus códigos de recuperação",
    leaveText: "Sem eles, um celular perdido deixa você de fora até um admin ajudar. Você não verá estes códigos de novo.",
  },
  newCodes: {
    title: "Novos códigos de recuperação",
    text: "Seus códigos de recuperação antigos deixam de funcionar, e dez novos aparecem uma única vez.",
    make: "Criar novos códigos",
  },
  turnOff: {
    title: "Desativar o login em duas etapas?",
    text: "O login vai pedir só a sua senha. Seus códigos de recuperação deixam de funcionar.",
    action: "Desativar",
  },
  required: {
    title: "Configurar o login em duas etapas",
    lead: "Este servidor pede que todos entrem também com um código de um app autenticador. Configure para continuar.",
    start: "Configurar agora",
    signOut: "Sair",
    signOutFailed: "Não foi possível sair. Tente de novo.",
  },
  admin: {
    column: "Duas etapas",
    on: "Duas etapas ativado",
    remove: "Remover o login em duas etapas…",
    removePrimary: "Só o administrador principal pode desativar o próprio login em duas etapas, nas Configurações.",
    removeTitle: "Remover o login em duas etapas de {{name}}?",
    removeText: "Para um celular perdido sem códigos de recuperação restantes. {{name}} passa a entrar só com a senha e fica sabendo disso no próximo login.",
    removeAction: "Remover",
  },
} satisfies Messages<typeof en>;
