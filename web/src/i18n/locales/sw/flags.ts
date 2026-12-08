// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/flags";

export default {
  flag: "Bendera",
  none: "Hakuna bendera",
  label: {
    red: "Nyekundu",
    green: "Kijani",
    blue: "Bluu",
    purple: "Zambarau",
    yellow: "Njano",
    white: "Nyeupe",
    done: "Imekamilika",
    important: "Muhimu",
  },
  name: {
    red: "Bendera nyekundu",
    green: "Bendera ya kijani",
    blue: "Bendera ya bluu",
    purple: "Bendera ya zambarau",
    yellow: "Bendera ya njano",
    white: "Bendera nyeupe",
    done: "Imekamilika",
    important: "Muhimu",
  },
  chips: {
    label: "Tafuta kwa bendera",
    any: "Bendera yoyote",
  },
  line: {
    change: "Badilisha bendera",
  },
  menu: {
    inText: "Bendera hii imeandikwa ndani ya maandishi ya dokezo ({{tag}}); ibadilishe hapo.",
    readOnly: "Unaweza kusoma dokezo hili tu.",
  },
  tick: {
    question: "Uliweke pia kuwa limekamilika kwenye kalenda?",
    justFlag: "Bendera tu",
    markDone: "Weka limekamilika",
  },
  written: {
    label: "Bendera imebadilishwa",
    removed: "Bendera imeondolewa",
    ticked: "Imewekewa tiki",
    tickedAndDone: "Imewekewa tiki na kukamilishwa",
    important: "Imewekwa kuwa muhimu",
    flagged: "Imewekewa bendera: {{flag}}",
  },
} satisfies Messages<typeof en>;
