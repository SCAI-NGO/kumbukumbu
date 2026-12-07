// SPDX-License-Identifier: AGPL-3.0-or-later
// The console's own words around the shell; commands, their help and what they print stay as the shell has them.
export default {
  title: "Console",
  needsConnection: "The console needs a connection. It's back when you are.",
  welcome: "Kumbu² console, not a bash, and read-only. Type help for the commands, help <command> for details.",
  output: "Console output",
  suggestions: "Suggestions",
  commandLine: "Command line",
  command: "Command",
  imageFrom: "Image from {{command}}",
  error: "Error:",
  hiddenAgain: "(a note that's hidden again)",
  loading: "Loading …",
  scheme: "Console scheme",
  schemeIs: "Console scheme: {{scheme}}",
  schemes: { plain: "Plain", green: "Green", amber: "Amber" },
} as const;
