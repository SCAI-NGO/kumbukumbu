// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Compartilhado com o Kumbu²",
  goesTo: "Os itens compartilhados vão para",
  note: "Nota",
  inbox: "Inbox",
  choose: "Escolher outra nota…",
  newNote: "Nova nota…",
  back: "Voltar",
  name: "Nome",
  folder: "Pasta",
  topLevel: "{{vault}} (nível principal)",
  useName: "Usar este nome",
  exists: "Já existe uma nota chamada {{name}}.",
  badName: "Esse nome não pode ser usado: ele não pode ficar vazio, começar com ponto, conter / \\ : * ? \" < > | ou caracteres invisíveis, ser um nome reservado pelo Windows (como CON) nem passar de 255 bytes.",
  empty: "Nenhuma nota aqui.",
  gone: "Essa nota não existe mais.",
  saveTo: "Salvar em {{vault}} › {{note}}",
  retry: "Tentar de novo",
  discard: "Descartar",
  saved: "Salvo em {{vault}} › {{name}}",
  open: "Abrir",
  nothing: "Nada esperando para ser salvo. Compartilhe um texto, um link ou um arquivo com o Kumbu² a partir de outro app: no Android e, no computador, no Chrome ou no Edge, depois de instalar o Kumbu² como app.",
  noVault: "Não há nenhum cofre em que você possa escrever para salvar isto.",
  full: "Esse compartilhamento não foi guardado: no máximo {{count}} compartilhamentos e {{size}} no total podem esperar neste dispositivo. Salve ou descarte o que está esperando e compartilhe de novo.",
} satisfies Messages<typeof en>;
