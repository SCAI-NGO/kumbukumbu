// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Ajouter depuis",
    titleOne: "Ajouter depuis {{source}}",
    into: "Dans {{folder}}",
    source: "Provenance",
  },
} satisfies Messages<typeof en>;
