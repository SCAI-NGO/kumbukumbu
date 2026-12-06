// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  replacementNotUnderstood: "{{form}} is not understood; write $<name> for a named group, $1 for a numbered one, $& for the whole match, $$ for a dollar sign",
  bar: {
    label: "Find in note",
    find: "Find",
    noMatches: "No matches",
    atOf: "{{at}} of {{total}}",
    atOfMore: "{{at}} of {{total}}+",
    replaced_one: "Replaced {{count}}. {{status}}",
    replaced_other: "Replaced {{count}}. {{status}}",
    matches: "Matches",
    previous: "Previous match",
    next: "Next match",
    close: "Close find",
    withKeys: "{{name}} ({{keys}})",
    matchCase: "Match case",
    wholeWord: "Whole word",
    regex: "Regular expression",
    replace: "Replace",
    replaceWith: "Replace with",
    replaceAll: "Replace all",
  },
} as const;
