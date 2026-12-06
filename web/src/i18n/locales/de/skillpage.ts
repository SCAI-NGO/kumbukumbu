// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Stand vom {{when}}",
  download: "Als .zip herunterladen",
  downloadFailed: "Das .zip ließ sich nicht herunterladen; öffne den Link noch einmal und versuch es erneut.",
  scripts: "Dieser Skill enthält Skripte. Kumbu² führt sie nie aus; ein Harness, dem du den Skill gibst, vielleicht schon.",
  add: "Zu meinen Skills hinzufügen",
  needsAccount: "Braucht ein Konto auf diesem Server.",
  files: "Dateien",
  loading: "Wird geladen …",
  none: "Dieser Link öffnet keinen geteilten Skill: Der Code ist falsch, oder der Skill ist nicht mehr geteilt.",
  off: "Geteilte Skills lassen sich auf diesem Server nicht öffnen.",
  busy: "Zu viele Versuche; warte eine Minute und versuch es dann noch einmal.",
  failed: "Der Skill ließ sich nicht laden; versuch es später noch einmal.",
} satisfies Messages<typeof en>;
