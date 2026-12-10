// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Partagé avec Kumbu²",
  goesTo: "Les éléments partagés vont dans",
  save: "Enregistrer dans {{vault}}",
  retry: "Réessayer",
  discard: "Abandonner",
  saved: "Enregistré dans {{vault}} › {{name}}",
  open: "Ouvrir",
  nothing: "Rien n’attend d’être enregistré. Partagez du texte, un lien ou un fichier avec Kumbu² depuis une autre application : sur Android, et dans Chrome ou Edge sur un ordinateur, une fois Kumbu² installé comme application.",
  noVault: "Aucun coffre où vous pouvez écrire pour enregistrer ceci.",
  full: "Ce partage n’a pas été conservé : au plus {{count}} partages et {{size}} au total peuvent attendre sur cet appareil. Enregistrez ou abandonnez ce qui attend, puis partagez-le à nouveau.",
} satisfies Messages<typeof en>;
