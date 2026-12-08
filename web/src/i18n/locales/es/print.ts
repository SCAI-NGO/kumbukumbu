// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Creando el documento de Word…",
    failed: "No se pudo crear el documento de Word. Inténtalo de nuevo o imprime la nota como PDF.",
  },
} satisfies Messages<typeof en>;
