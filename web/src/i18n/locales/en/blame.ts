// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  title: "Who wrote what",
  needsConnection: "Who wrote what needs a connection. It's back when you are.",
  loading: "Loading …",
  empty: "This note is empty: no one has written in it yet.",
  sections: "Sections",
  writers: "Writers",
  writersOf: "Writers of {{title}}",
  device: "Obsidian device",
  legend: {
    firstBy_one: "{{n}} section by {{name}}",
    firstBy_other: "{{n}} sections by {{name}}",
    by: "{{n}} by {{name}}",
    firstBefore_one: "{{n}} section from before {{day}}",
    firstBefore_other: "{{n}} sections from before {{day}}",
    before: "{{n}} from before {{day}}",
  },
  dropped: "The record of who wrote each line started again at {{when}}, after more than {{max}} changes of writer; lines from before are older than that.",
  since: "Kumbu² records who wrote each line from version 0.6.0 on; lines from before {{when}} are older than what the note's history keeps.",
  before: "Before {{when}}",
  andOthers: "{{name}} and others",
  count: {
    before_one: "Before {{when}}, {{n}} line",
    before_other: "Before {{when}}, {{n}} lines",
    by_one: "{{name}}, {{n}} line, <when></when>",
    by_other: "{{name}}, {{n}} lines, <when></when>",
  },
} as const;
