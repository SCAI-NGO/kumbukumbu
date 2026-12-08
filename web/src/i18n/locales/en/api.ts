// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  error: {
    passwordRequired: "This needs your password, so nothing was done.",
    unreachable: "The server can't be reached right now. Try again in a moment.",
    unexpected: "Something went wrong. Try again.",
    server: "Something went wrong on the server. Try again in a moment.",
    fault: "Something went wrong on the server (fault {{fault}}). Try again; if it keeps happening, tell your admin this fault number.",
  },
  storage: {
    free: "Empty the trash or ask your admin for more.",
    freeWithArchive: "Empty the trash or the archive, or ask your admin for more.",
    full: "Your storage is full. {{free}}",
    fullOf: "Your storage is full ({{limit}}). {{free}}",
  },
  writer: {
    you: "You",
    device: "You in Obsidian ({{device}})",
    agent: "Agent {{writer}}",
    agentOfAnother: "Agent of another user",
    agentOfFormer: "Agent of a former member",
  },
  counts: {
    changed_one: "{{count}} changed",
    changed_other: "{{count}} changed",
    added_one: "{{count}} added",
    added_other: "{{count}} added",
    renamed_one: "{{count}} renamed",
    renamed_other: "{{count}} renamed",
    deleted_one: "{{count}} deleted",
    deleted_other: "{{count}} deleted",
    restored_one: "{{count}} restored",
    restored_other: "{{count}} restored",
    folders_one: "{{count}} folder",
    folders_other: "{{count}} folders",
  },
  publications: {
    changed: "Something changed in the vault: check the list again.",
  },
  refusal: {
    closing: "{{vault}} is read-only: its owner deleted their account, and it is closing.",
    ownerInactive: "{{vault}} is read-only while its owner's account is deactivated.",
    readOnly: "You can only read {{vault}}.",
    structural: "Only those who may maintain {{vault}} can change its board's columns.",
    protected: "{{name}} is read-only.",
  },
  protection: {
    readOnly: "Read-only",
    byYou: "Read-only, by you",
    byOwner: "Read-only, by its owner",
    vaultByYou: "{{vault}} is read-only, by you",
    vaultByOwner: "{{vault}} is read-only, by its owner",
    marked: "Marked read-only",
    cleared: "No longer read-only",
  },
  owner: {
    gone: "The owner",
  },
  duplicate: {
    tooMany: "There are already 99 copies of {{name}}; rename one and try again.",
  },
} as const;
