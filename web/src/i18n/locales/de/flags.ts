// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Markierung",
  none: "Keine Markierung",
  label: {
    red: "Rot",
    green: "Grün",
    blue: "Blau",
    purple: "Lila",
    yellow: "Gelb",
    white: "Weiß",
    done: "Erledigt",
    important: "Wichtig",
  },
  name: {
    red: "Rote Markierung",
    green: "Grüne Markierung",
    blue: "Blaue Markierung",
    purple: "Lila Markierung",
    yellow: "Gelbe Markierung",
    white: "Weiße Markierung",
    done: "Erledigt",
    important: "Wichtig",
  },
  chips: {
    label: "Nach Markierung suchen",
    any: "Jede Markierung",
  },
  line: {
    change: "Markierung ändern",
  },
  menu: {
    inText: "Diese Markierung steht im Text der Notiz ({{tag}}); ändere sie dort.",
    readOnly: "Du kannst diese Notiz nur lesen.",
  },
  tick: {
    question: "Auch im Kalender als erledigt markieren?",
    justFlag: "Nur die Markierung",
    markDone: "Als erledigt markieren",
  },
  written: {
    label: "Markierung geändert",
    removed: "Markierung entfernt",
    ticked: "Abgehakt",
    tickedAndDone: "Abgehakt und als erledigt markiert",
    important: "Als wichtig markiert",
    flagged: "{{flag}} markiert",
  },
} satisfies Messages<typeof en>;
