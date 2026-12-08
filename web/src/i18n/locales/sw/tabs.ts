// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Vichupo vilivyo wazi",
  close: "Funga {{title}}",
  place: "Vichupo",
  next: "Kichupo kinachofuata",
  previous: "Kichupo kilichotangulia",
  closeTab: "Funga kichupo",
  closeOthers: "Funga vichupo vingine",
  closedGone: "“{{title}}” limefutwa, kwa hiyo kichupo chake kimefungwa.",
  closedGoneMany: "Vichupo vimefungwa: madokezo yao yamefutwa.",
} satisfies Messages<typeof en>;
