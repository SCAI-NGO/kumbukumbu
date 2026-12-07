// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/skillpage";

export default {
  snapshot: "Copie du {{when}}",
  download: "Télécharger en .zip",
  downloadFailed: "Le .zip n’a pas pu être téléchargé ; ouvrez à nouveau le lien et réessayez.",
  scripts: "Ce skill contient des scripts. Kumbu² ne les exécute jamais ; un harnais auquel vous confiez le skill peut le faire.",
  add: "Ajouter à mes skills",
  needsAccount: "Nécessite un compte sur ce serveur.",
  files: "Fichiers",
  loading: "Chargement…",
  none: "Ce lien n’ouvre aucun skill partagé : le code est erroné, ou le skill n’est plus partagé.",
  off: "Les skills partagés ne peuvent pas être ouverts sur ce serveur.",
  busy: "Trop de tentatives ; patientez une minute et réessayez.",
  failed: "Le skill n’a pas pu être chargé ; réessayez plus tard.",
} satisfies Messages<typeof en>;
