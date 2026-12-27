// SPDX-License-Identifier: AGPL-3.0-or-later
// What a person is told, once, before their text goes to a provider outside this server (ADR 0228).

export default {
  title: {
    note: "This note goes to {{provider}}",
    picture: "This picture goes to {{provider}}",
    pdf: "This PDF goes to {{provider}}",
    dictate: "What you say goes to {{provider}}",
  },
  ai: "It gets what an AI action works on: the note, the picture or the pages of the PDF, and where an action needs them the linked notes you choose and your glossaries. Never the whole vault.",
  voice: "It gets the text that is read aloud to you and, when you dictate, what you say.",
  terms: "How long {{provider}} keeps it, and what for, is set by its terms, not by Kumbu².",
  once: "Kumbu² asks once for each provider.",
  notNow: "Not now",
  notSent: "Nothing was sent.",
  ownKey: {
    ai: "With your key, what an AI action works on goes to {{provider}}, under the contract you have with it.",
    voice: "With your key, the text read aloud and what you dictate go to {{provider}}, under the contract you have with it.",
    search: "With your key, the text of the vaults you choose it for and your searches in them go to {{provider}}, under the contract you have with it.",
  },
  agents: "What an agent reads goes to the company behind its AI, under the terms you have with them. Give it only the vaults it needs.",
  vault: {
    ready: "Better search by meaning is ready. For it, the text of every section in <em>{{vault}}</em> is sent to <em>{{provider}}</em>, now and for every change, and so is what you search for.",
    keep: "Keep on this server",
    there: "Search by meaning in <em>{{vault}}</em> runs at <em>{{provider}}</em>, as this server is set up: the text of every section is sent there, now and for every change, and so is what you search for.",
    allRight: "All right",
    back: "Use this server instead",
  },
} as const;
