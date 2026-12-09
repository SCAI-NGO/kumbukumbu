// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/watch";

export default {
  watch: "Auf Änderungen beobachten",
  title: "Beobachtet",
  changes_one: "{{n}} Änderung",
  changes_other: "{{n}} Änderungen",
  none: "Nichts Neues, seit du zuletzt geschaut hast",
  markAllSeen: "Alles als gesehen markieren",
  gone: "Gelöscht, daher nicht mehr beobachtet",
  notes: "Geänderte Notizen in {{folder}}",
} satisfies Messages<typeof en>;
