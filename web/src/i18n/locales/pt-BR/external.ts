// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Adicionar de",
    titleOne: "Adicionar de {{source}}",
    into: "Em {{folder}}",
    source: "Fonte",
  },
  movesNeedConnection: "Precisa de conexão: os links para ele são atualizados no servidor.",
} satisfies Messages<typeof en>;
