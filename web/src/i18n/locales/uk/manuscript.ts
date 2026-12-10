// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/manuscript";

export default {
  title: "Рукопис",
  print: "Друкувати або зберегти як PDF…",
  word: "Експортувати як Word…",
  loading: "Читання нотаток…",
  noFolder: "Цієї теки більше немає.",
  tooMany: "Ця тека містить нотаток: {{count}}, більше ніж {{most}}, які збирає рукопис. Зберіть меншу теку або назвіть розділи у списку compile:.",
  listTooLong: "Рукопис збирає щонайбільше {{most}} нотаток: решту списку compile: пропущено.",
  orderTree: "У порядку дерева. Нотатка тут зі списком compile: у властивостях задає порядок замість нього.",
  orderListed: "У порядку списку compile: цієї теки.",
  missing: "Не знайдено в цій теці: {{names}}",
  empty: "Тут немає нотаток для збирання.",
} satisfies Messages<typeof en>;
