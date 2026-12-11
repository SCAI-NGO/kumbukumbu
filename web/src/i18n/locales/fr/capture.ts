// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/capture";

export default {
  title: "Partagé avec Kumbu²",
  goesTo: "Les éléments partagés vont dans",
  note: "Note",
  inbox: "Inbox",
  choose: "Choisir une autre note…",
  newNote: "Nouvelle note…",
  back: "Retour",
  name: "Nom",
  folder: "Dossier",
  topLevel: "{{vault}} (premier niveau)",
  useName: "Utiliser ce nom",
  exists: "Une note nommée {{name}} existe déjà.",
  badName: "Ce nom n’est pas utilisable : il ne peut être vide, commencer par un point, contenir / \\ : * ? \" < > | ou des caractères invisibles, être un nom réservé par Windows (comme CON) ni dépasser 255 octets.",
  empty: "Aucune note ici.",
  gone: "Cette note n’existe plus.",
  saveTo: "Enregistrer dans {{vault}} › {{note}}",
  retry: "Réessayer",
  discard: "Abandonner",
  saved: "Enregistré dans {{vault}} › {{name}}",
  open: "Ouvrir",
  nothing: "Rien n’attend d’être enregistré. Partagez du texte, un lien ou un fichier avec Kumbu² depuis une autre application : sur Android, et dans Chrome ou Edge sur un ordinateur, une fois Kumbu² installé comme application.",
  noVault: "Aucun coffre où vous pouvez écrire pour enregistrer ceci.",
  full: "Ce partage n’a pas été conservé : au plus {{count}} partages et {{size}} au total peuvent attendre sur cet appareil. Enregistrez ou abandonnez ce qui attend, puis partagez-le à nouveau.",
} satisfies Messages<typeof en>;
