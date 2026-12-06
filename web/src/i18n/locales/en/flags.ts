// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  flag: "Flag",
  none: "No flag",
  label: {
    red: "Red",
    green: "Green",
    blue: "Blue",
    purple: "Purple",
    yellow: "Yellow",
    white: "White",
    done: "Done",
    important: "Important",
  },
  name: {
    red: "Red flag",
    green: "Green flag",
    blue: "Blue flag",
    purple: "Purple flag",
    yellow: "Yellow flag",
    white: "White flag",
    done: "Done",
    important: "Important",
  },
  chips: {
    label: "Find by flag",
    any: "Any flag",
  },
  line: {
    change: "Change the flag",
  },
  menu: {
    inText: "This flag is written in the note's text ({{tag}}); change it there.",
    readOnly: "You can only read this note.",
  },
  tick: {
    question: "Also mark it done in the calendar?",
    justFlag: "Just the flag",
    markDone: "Mark done",
  },
  written: {
    label: "Flag changed",
    removed: "Flag removed",
    ticked: "Ticked",
    tickedAndDone: "Ticked and marked done",
    important: "Marked important",
    flagged: "Flagged {{flag}}",
  },
} as const;
