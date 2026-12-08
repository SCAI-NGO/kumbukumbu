// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Segui le modifiche",
  title: "Seguiti",
  changes_one: "{{n}} modifica",
  changes_many: "{{n}} modifiche",
  changes_other: "{{n}} modifiche",
  none: "Niente di nuovo dall'ultima volta che hai guardato",
  markAllSeen: "Segna tutto come visto",
  gone: "Eliminato, quindi non più seguito",
  notes: "Note modificate in {{folder}}",
} satisfies Messages<typeof en>;
