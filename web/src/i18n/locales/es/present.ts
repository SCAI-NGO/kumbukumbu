// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Presentación",
  nothing: "Esta nota no tiene nada que presentar.",
  previous: "Diapositiva anterior",
  next: "Diapositiva siguiente",
  end: "Terminar presentación",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
