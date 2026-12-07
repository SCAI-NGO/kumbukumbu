// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "Impressum",
  privacy: "Datenschutz",
  label: "Rechtliches",
  title: "Impressum und Datenschutz",
  none: "Dieser Server zeigt kein Impressum und keine Datenschutzerklärung.",
  back: "Zurück zu Kumbu²",
  noBanner: "Kein Cookie-Banner: Kumbu² speichert nur, was es zum Funktionieren braucht, ohne Analyse und ohne Tracking.",
} satisfies Messages<typeof en>;
