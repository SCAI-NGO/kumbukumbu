// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Console",
  needsConnection: "O console precisa de conexão. Volta assim que você estiver on-line.",
  welcome: "Console do Kumbu², não é um bash, e somente leitura. Digite help para ver os comandos e help <command> para detalhes.",
  output: "Saída do console",
  suggestions: "Sugestões",
  commandLine: "Linha de comando",
  command: "Comando",
  imageFrom: "Imagem de {{command}}",
  error: "Erro:",
  hiddenAgain: "(uma nota que voltou a ficar oculta)",
  loading: "Carregando…",
  scheme: "Esquema do console",
  schemeIs: "Esquema do console: {{scheme}}",
  schemes: { plain: "Simples", green: "Verde", amber: "Âmbar" },
} satisfies Messages<typeof en>;
