// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "Mentions légales",
  privacy: "Confidentialité",
  label: "Informations légales",
  title: "Mentions légales et confidentialité",
  none: "Ce serveur n’affiche ni mentions légales ni déclaration de confidentialité.",
  back: "Retour à Kumbu²",
  noBanner: "Pas de bandeau de cookies : Kumbu² ne garde que ce dont il a besoin pour fonctionner, sans mesure d’audience ni pistage.",
} satisfies Messages<typeof en>;
