// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/emoji";

export default {
  search: "Buscar emojis",
  recent: "Usados recentemente",
  loading: "Carregando emojis…",
  empty: "Nenhum emoji encontrado",
  skinTone: "Tom de pele",
  remove: "Remover ícone",
  vaultIcon: "Ícone de {{vault}}",
  insert: "Inserir um emoji",
} satisfies Messages<typeof en>;
