// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Offene Tabs",
  close: "{{title}} schließen",
  place: "Tabs",
  next: "Nächster Tab",
  previous: "Vorheriger Tab",
  closeTab: "Tab schließen",
  closeOthers: "Andere Tabs schließen",
  closedGone: "„{{title}}“ wurde gelöscht, sein Tab ist zu.",
  closedGoneMany: "Tabs geschlossen: ihre Notizen wurden gelöscht.",
} satisfies Messages<typeof en>;
