// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  page: {
    title: "Tasks",
    things: "tasks",
    loading: "Reading your tasks…",
    needsConnection: "Your tasks are read on the server. They show again once you're back online.",
    empty: "No open tasks. Every line like “- [ ] Call the bank” in a note shows here.",
    emptyVault: "No open tasks in {{vault}}.",
    vaults: "Vaults",
    allVaults: "All vaults",
    noDate_one: "No date · {{count}}",
    noDate_other: "No date · {{count}}",
    ticked: "Done: {{title}}",
  },
  groups: { overdue: "Overdue", today: "Today", week: "Next 7 days", later: "Later", noDate: "No date" },
  meta: {
    due: "due {{day}}",
    scheduled: "scheduled {{day}}",
    starts: "starts {{day}}",
    repeats: "repeats {{rule}}",
    priority: { highest: "highest priority", high: "high priority", medium: "medium priority", low: "low priority", lowest: "lowest priority" },
  },
  day: { label: "Tasks" },
  whatsOn: { title: "Tasks", all: "All tasks" },
} as const;
