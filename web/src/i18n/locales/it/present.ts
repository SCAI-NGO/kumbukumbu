// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Presentazione",
  nothing: "Questa nota non ha nulla da presentare.",
  previous: "Diapositiva precedente",
  next: "Diapositiva successiva",
  end: "Termina presentazione",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
