// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Veröffentlicht",
  things: "veröffentlichte Notizen",
  lead: "Die Notizen deiner Vaults, die alle mit ihrem Link lesen können, so wie ihre Kopie erstellt wurde.",
  off: "Veröffentlichen ist auf diesem Server abgeschaltet, daher zeigen die Links nichts, bis es wieder an ist. Zurückziehen funktioniert weiterhin.",
  empty: "Die Notizen, die du veröffentlichst, erscheinen hier, mit ihren Links.",
  copyFailed: "Der Link ließ sich nicht kopieren.",
  snapshot: "Stand {{when}}",
  linked_one: "{{n}} verlinkte Notiz",
  linked_other: "{{n}} verlinkte Notizen",
  by: "von „{{name}}“",
  openNote: "Notiz öffnen",
  openPublic: "Öffentliche Seite öffnen",
  compare: "Mit der Kopie vergleichen",
  unpublish: "Veröffentlichung zurückziehen…",
  changed: "Geändert",
  updateCopy: "Kopie aktualisieren",
  copyLink: "Link kopieren",
  autoOn: "aktualisiert sich automatisch",
  autoTurnOn: "Automatisch aktualisieren",
  autoOff: "Nicht mehr automatisch aktualisieren",
} satisfies Messages<typeof en>;
