// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  series: { you: "You", others: "Other people", agents: "Agents" },
  chart: {
    legend: "Legend",
    summary: "{{day}}: {{counts}}",
    count: "{{series}} {{n}}",
    days: "Writes per day. Arrow keys move between days.",
  },
  page: {
    offline: "The activity chart needs a connection to the server.",
    intro_one: "Notes and files written per day, over the last {{n}} day. A note counts once for each stretch of writing in it, however often it was saved.",
    intro_other: "Notes and files written per day, over the last {{n}} days. A note counts once for each stretch of writing in it, however often it was saved.",
    vaults: "Vaults",
    allVaults: "All vaults",
    quiet: "Nothing written in this time. Writes are counted from Kumbu² 0.9.0 on.",
  },
} as const;
