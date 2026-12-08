// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Abas abertas",
  close: "Fechar {{title}}",
  place: "Abas",
  next: "Próxima aba",
  previous: "Aba anterior",
  closeTab: "Fechar aba",
  closeOthers: "Fechar as outras abas",
  closedGone: "“{{title}}” foi excluída, então a aba dela foi fechada.",
  closedGoneMany: "Abas fechadas: as notas delas foram excluídas.",
} satisfies Messages<typeof en>;
