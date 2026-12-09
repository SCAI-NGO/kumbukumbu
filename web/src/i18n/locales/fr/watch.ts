// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Suivre les modifications",
  title: "Suivis",
  changes_one: "{{n}} modification",
  changes_many: "{{n}} modifications",
  changes_other: "{{n}} modifications",
  none: "Rien de nouveau depuis votre dernier passage",
  markAllSeen: "Tout marquer comme vu",
  gone: "Supprimé, donc plus suivi",
  notes: "Notes modifiées dans {{folder}}",
} satisfies Messages<typeof en>;
