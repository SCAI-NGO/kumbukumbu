// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/print";

export default {
  word: {
    making: "Création du document Word…",
    failed: "Le document Word n’a pas pu être créé. Réessayez, ou imprimez la note en PDF.",
  },
} satisfies Messages<typeof en>;
