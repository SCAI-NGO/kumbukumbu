// SPDX-License-Identifier: AGPL-3.0-or-later
export default {
  opening: {
    lead: "Opening your notes…",
  },
  passwordPrompt: {
    title: "Confirm your password",
    text: "It's a while since you last gave your password on this device. Give it again to go on.",
    confirm: "Confirm",
  },
  passwordField: {
    show: "Show password",
    hide: "Hide password",
    policy: "At least 12 characters, and not one of the most common passwords.",
    weakest: "Username and password are less safe than GitHub with a passkey; those come later.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Give members 7 days</b>: it stays read-only for its members for 7 days, so that they can export what they need, and is then deleted.",
    giveMembers_other: "<b>Give members 7 days</b>: each stays read-only for its members for 7 days, so that they can export what they need, and is then deleted.",
    deleteNow_one: "<b>Delete it for everyone now</b>: it is deleted at once, and each member is told that the owner deleted it.",
    deleteNow_other: "<b>Delete them for everyone now</b>: each is deleted at once, and each member is told that the owner deleted it.",
  },
  toast: {
    dismiss: "Dismiss",
  },
  sheet: {
    close: "Close {{title}}",
  },
  confirmTyped: {
    password: "Your password",
    typeWord: "Type <word>{{word}}</word> to confirm",
  },
  listFilter: {
    all: "All",
    status: "Status",
    showing: "Showing {{shown}} of {{total}}",
    showAll: "Show all",
    noMatch: "No {{noun}} match.",
  },
  list: {
    search: "Search {{things}}",
    filters: "Filters",
    noMatch: "No {{things}} match “{{query}}”.",
    earlier_one: "{{count}} earlier",
    earlier_other: "{{count}} earlier",
    pages: "Pages",
    range: "{{from}}–{{to}} of {{total}}",
    previousPage: "Previous page",
    nextPage: "Next page",
    actions: "Actions",
    actionsFor: "Actions for {{title}}",
    removeQuestion: "{{label}}?",
  },
  recoveryKey: {
    lock: "Save the recovery key first",
    file: "Kumbu² recovery key\n\n{{key}}\n\nKeep it somewhere safe, such as a password manager, and not on this device.\nTogether with your username it sets a new password and opens your notes, so whoever has both has your account.\nIt is shown only once: Kumbu² can't show it again.\n",
    lead: "This is shown only now. If you forget your password, this key is the only way back to your notes: nobody can reset it for you, not even an admin.",
    label: "Recovery key",
    download: "Download",
    copyAgain: "Copy again",
    copyFailed: "Copying didn't work. Select the key and copy it by hand, or download it.",
    stored: "I have stored my recovery key somewhere safe, such as a password manager.",
    first: "Download or copy the key first.",
    leaveTitle: "You haven't saved your recovery key",
    leaveText: "Without it, a forgotten password means your notes are gone. You won't see this key again.",
  },
  leave: {
    stay: "Stay",
    leave: "Leave without it",
  },
  appError: {
    pageTitle: "This page didn't load",
    loadTitle: "This didn't load",
    updated: "Kumbu² may have been updated meanwhile. Reloading usually helps.",
    reload: "Reload",
    openVaults: "Open the vaults",
    blockFailed: "This block couldn't be shown. The rest of the note is fine, and Write mode shows the block's text.",
  },
} as const;
