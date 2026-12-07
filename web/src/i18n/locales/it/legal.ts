// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "Note legali",
  privacy: "Privacy",
  label: "Informazioni legali",
  title: "Note legali e privacy",
  none: "Questo server non mostra note legali né informativa sulla privacy.",
  back: "Torna a Kumbu²",
  noBanner: "Nessun banner dei cookie: Kumbu² conserva solo ciò che gli serve per funzionare, senza statistiche né tracciamento.",
} satisfies Messages<typeof en>;
