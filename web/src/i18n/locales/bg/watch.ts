// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Следи за промени",
  title: "Следени",
  changes_one: "{{n}} промяна",
  changes_other: "{{n}} промени",
  none: "Нищо ново, откакто погледнахте за последно",
  markAllSeen: "Маркирай всичко като видяно",
  gone: "Изтрито, затова вече не се следи",
  notes: "Променени бележки в {{folder}}",
} satisfies Messages<typeof en>;
