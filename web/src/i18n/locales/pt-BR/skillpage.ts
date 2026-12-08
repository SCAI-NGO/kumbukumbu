// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Cópia de {{when}}",
  download: "Baixar como .zip",
  downloadFailed: "Não foi possível baixar o .zip; abra o link de novo e tente outra vez.",
  scripts: "Esta skill contém scripts. O Kumbu² nunca os executa; um ambiente de agente a que você der a skill pode executar.",
  add: "Adicionar às minhas skills",
  needsAccount: "Precisa de uma conta neste servidor.",
  files: "Arquivos",
  loading: "Carregando…",
  none: "Este link não abre uma skill compartilhada: o código está errado, ou a skill não é mais compartilhada.",
  off: "Não é possível abrir skills compartilhadas neste servidor.",
  busy: "Tentativas demais; espere um minuto e tente de novo.",
  failed: "Não foi possível carregar a skill; tente de novo mais tarde.",
} satisfies Messages<typeof en>;
