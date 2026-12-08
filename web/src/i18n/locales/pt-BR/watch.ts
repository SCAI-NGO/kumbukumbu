// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Acompanhar alterações",
  title: "Acompanhados",
  changes_one: "{{n}} alteração",
  changes_many: "{{n}} alterações",
  changes_other: "{{n}} alterações",
  none: "Nada de novo desde a última vez que você olhou",
  markAllSeen: "Marcar tudo como visto",
  gone: "Excluído, então não é mais acompanhado",
  notes: "Notas alteradas em {{folder}}",
} satisfies Messages<typeof en>;
