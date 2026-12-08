// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tabs";

export default {
  label: "Schede aperte",
  close: "Chiudi {{title}}",
  place: "Schede",
  next: "Scheda successiva",
  previous: "Scheda precedente",
  closeTab: "Chiudi scheda",
  closeOthers: "Chiudi le altre schede",
  closedGone: "«{{title}}» è stata eliminata, la sua scheda è chiusa.",
  closedGoneMany: "Schede chiuse: le loro note sono state eliminate.",
} satisfies Messages<typeof en>;
