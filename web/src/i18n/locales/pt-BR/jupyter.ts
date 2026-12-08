// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jupyter";

export default {
  openAsNote: "Abrir como nota",
  opening: "Abrindo…",
  hint: "Um notebook Jupyter. Abra-o como uma nota ao lado para ler e executar aqui; o notebook continua como está.",
  notJson: "Este arquivo não é um notebook que o Kumbu² consiga ler.",
  notNotebook: "Este arquivo não é um notebook Jupyter.",
  version: "Este notebook está em um formato anterior ao nbformat 4. Abra e salve no Jupyter primeiro.",
  tooLarge: "Este notebook é grande demais para uma nota: uma nota comporta no máximo 1 MiB de texto.",
} satisfies Messages<typeof en>;
