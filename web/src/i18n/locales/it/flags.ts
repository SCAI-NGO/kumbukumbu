// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Bandierina",
  none: "Nessuna bandierina",
  label: {
    red: "Rossa",
    green: "Verde",
    blue: "Blu",
    purple: "Viola",
    yellow: "Gialla",
    white: "Bianca",
    done: "Fatto",
    important: "Importante",
  },
  name: {
    red: "Bandierina rossa",
    green: "Bandierina verde",
    blue: "Bandierina blu",
    purple: "Bandierina viola",
    yellow: "Bandierina gialla",
    white: "Bandierina bianca",
    done: "Fatto",
    important: "Importante",
  },
  chips: {
    label: "Trova per bandierina",
    any: "Qualsiasi bandierina",
  },
  line: {
    change: "Cambia la bandierina",
  },
  menu: {
    inText: "Questa bandierina è scritta nel testo della nota ({{tag}}); cambiala lì.",
    readOnly: "Puoi solo leggere questa nota.",
  },
  tick: {
    question: "Segnarla come fatta anche nel calendario?",
    justFlag: "Solo la bandierina",
    markDone: "Segna come fatta",
  },
  written: {
    label: "Bandierina cambiata",
    removed: "Bandierina rimossa",
    ticked: "Spuntata",
    tickedAndDone: "Spuntata e segnata come fatta",
    important: "Segnata come importante",
    flagged: "Bandierina {{flag}}",
  },
} satisfies Messages<typeof en>;
