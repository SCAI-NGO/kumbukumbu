// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Présentation",
  nothing: "Cette note n’a rien à présenter.",
  previous: "Diapositive précédente",
  next: "Diapositive suivante",
  end: "Terminer la présentation",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
