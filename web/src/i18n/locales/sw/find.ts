// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/find";

export default {
  replacementNotUnderstood: "{{form}} haieleweki; andika $<name> kwa kundi lenye jina, $1 kwa kundi lenye namba, $& kwa ulinganifu wote, $$ kwa alama ya dola",
  bar: {
    label: "Tafuta ndani ya dokezo",
    find: "Tafuta",
    noMatches: "Hakuna vinavyolingana",
    atOf: "{{at}} kati ya {{total}}",
    atOfMore: "{{at}} kati ya {{total}}+",
    replaced_one: "Kimebadilishwa: {{count}}. {{status}}",
    replaced_other: "Vimebadilishwa: {{count}}. {{status}}",
    matches: "Vinavyolingana",
    previous: "Kinacholingana kilichotangulia",
    next: "Kinacholingana kinachofuata",
    close: "Funga utafutaji",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Zingatia herufi kubwa na ndogo",
    wholeWord: "Neno zima",
    regex: "Usemi wa kawaida (regex)",
    replace: "Badilisha",
    replaceWith: "Badilisha kwa",
    replaceAll: "Badilisha zote",
  },
} satisfies Messages<typeof en>;
