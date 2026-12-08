// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/console";

export default {
  title: "Konsoli",
  needsConnection: "Konsoli inahitaji muunganisho. Itarudi utakapounganishwa tena.",
  welcome: "Konsoli ya Kumbu², si bash, na ni ya kusoma tu. Andika help kuona amri, help <command> kwa maelezo zaidi.",
  output: "Matokeo ya konsoli",
  suggestions: "Mapendekezo",
  commandLine: "Mstari wa amri",
  command: "Amri",
  imageFrom: "Picha kutoka {{command}}",
  error: "Hitilafu:",
  hiddenAgain: "(dokezo lililofichwa tena)",
  loading: "Inapakia …",
  scheme: "Rangi za konsoli",
  schemeIs: "Rangi za konsoli: {{scheme}}",
  schemes: { plain: "Kawaida", green: "Kijani", amber: "Kaharabu" },
} satisfies Messages<typeof en>;
