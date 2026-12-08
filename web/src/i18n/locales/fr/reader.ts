// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Copie du {{when}}",
  loading: "Chargement…",
  off: "Les notes publiées ne peuvent pas être lues sur ce serveur.",
  busy: "Trop de tentatives ; patientez une minute et réessayez.",
  failed: "La note n’a pas pu être chargée ; réessayez plus tard.",
  copyFailed: "Impossible de copier. Sélectionnez le texte et copiez-le à la main.",
  contents: "Sommaire",
  copyMarkdown: "Copier en Markdown",
  aiLink: {
    label: "Lien pour votre IA",
    valid: "Valable jusqu’à {{time}}. Toute personne disposant de ce lien peut lire cette note jusque-là : il est destiné à être récupéré par une IA, pas à être publié dans une conversation.",
    none: "Le lien n’a pas pu être créé : ouvrez à nouveau le lien de la note.",
    failed: "Le lien n’a pas pu être créé ; réessayez plus tard.",
  },
  form: {
    label: "Lire une note publiée",
    enterCode: "Saisissez le code que vous avez reçu",
    wrong: "Ce code n’ouvre aucune note publiée.",
    read: "Lire",
  },
  password: {
    label: "Mot de passe de cette note",
    enter: "Cette note demande un mot de passe. Saisissez celui que vous avez reçu.",
    wrong: "Ce mot de passe n’ouvre pas la note.",
  },
  diagram: {
    tooLarge: "Ce diagramme est trop grand pour être dessiné ici.",
    draw: "Dessiner le diagramme",
    drawing: "Dessin du diagramme…",
    failed: "Ce diagramme ne peut pas être dessiné : {{reason}}",
    unavailable: "Les diagrammes ne peuvent pas être dessinés pour le moment.",
    notShown: "l’image n’a pas pu être affichée.",
    hideSource: "Masquer la source",
    showSource: "Afficher la source",
    fit: "Ajuster",
    fullSize: "Taille réelle",
    alt: "Diagramme",
    altOfType: "Diagramme ({{type}})",
  },
} satisfies Messages<typeof en>;
