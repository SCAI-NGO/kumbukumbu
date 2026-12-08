// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Criando o documento do Word…",
    failed: "Não foi possível criar o documento do Word. Tente de novo ou imprima a nota como PDF.",
  },
} satisfies Messages<typeof en>;
