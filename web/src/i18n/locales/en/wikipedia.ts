// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  add: {
    title: "Add articles",
    search: "Search Wikipedia or paste a link",
    languages: "Your Wikipedia languages: {{names}}",
    direct: "Added as you gave it",
    meanings: "Several meanings: show them",
    already: "Already in <note>{{path}}</note>",
    add_one: "Add {{n}} article",
    add_other: "Add {{n}} articles",
    added: "Added as <note>{{path}}</note>",
    none: "Nothing found on Wikipedia in your languages.",
    into: "Into {{folder}}",
  },
  languages: {
    title: "Wikipedia languages",
    lead: "Articles show in the first of your languages they have. Your choice holds on every device.",
    find: "Find a language",
    chosen: "Your languages, in order",
    others: "More languages",
    up: "Move {{name}} up",
    down: "Move {{name}} down",
    limit: "Choose 1 to {{max}} languages.",
  },
} as const;
