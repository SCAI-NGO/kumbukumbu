// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Cópia de {{when}}",
  loading: "Carregando…",
  off: "Não é possível ler notas publicadas neste servidor.",
  busy: "Tentativas demais; espere um minuto e tente de novo.",
  failed: "Não foi possível carregar a nota; tente de novo mais tarde.",
  copyFailed: "Não foi possível copiar. Selecione o texto e copie manualmente.",
  contents: "Sumário",
  copyMarkdown: "Copiar como Markdown",
  aiLink: {
    label: "Link para a sua IA",
    valid: "Válido até {{time}}. Até lá, qualquer pessoa com este link pode ler esta nota: ele serve para uma IA buscar a nota, não para ser postado em um chat.",
    none: "Não foi possível criar o link: abra o link da nota de novo.",
    failed: "Não foi possível criar o link; tente de novo mais tarde.",
  },
  form: {
    label: "Ler uma nota publicada",
    enterCode: "Digite o código que você recebeu",
    wrong: "Este código não abre nenhuma nota publicada.",
    read: "Ler",
  },
  password: {
    label: "Senha desta nota",
    enter: "Esta nota pede uma senha. Digite a que você recebeu.",
    wrong: "Esta senha não abre a nota.",
  },
  diagram: {
    tooLarge: "Este diagrama é grande demais para ser desenhado aqui.",
    draw: "Desenhar diagrama",
    drawing: "Desenhando o diagrama…",
    failed: "Não foi possível desenhar este diagrama: {{reason}}",
    unavailable: "Não é possível desenhar diagramas agora.",
    notShown: "não foi possível mostrar a imagem.",
    hideSource: "Ocultar código-fonte",
    showSource: "Mostrar código-fonte",
    fit: "Ajustar",
    fullSize: "Tamanho real",
    alt: "Diagrama",
    altOfType: "Diagrama ({{type}})",
  },
} satisfies Messages<typeof en>;
