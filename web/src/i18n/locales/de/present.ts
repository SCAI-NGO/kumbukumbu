// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Präsentation",
  nothing: "Diese Notiz hat nichts zu präsentieren.",
  previous: "Vorherige Folie",
  next: "Nächste Folie",
  end: "Präsentation beenden",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
