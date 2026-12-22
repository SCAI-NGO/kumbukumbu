// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Recherche sémantique",
    pdfText: "Lecture des PDF",
    driveIndex: "Indexation d’un lecteur",
    reEncryption: "Rechiffrement",
    pdfNotes: "Transformation d’un PDF en notes",
    other: "Une tâche de fond",
  },
  section: {
    needs: "Demande votre attention",
    running: "En cours",
    waiting: "En attente",
    paused: "En pause",
  },
  reason: {
    failed: "Fichiers qui n’ont pas pu être indexés : {{n}}. Ils ne se trouvent que par leurs mots.",
    budget: "Le budget de ce mois pour la recherche sémantique est épuisé. Cela reprend tout seul le {{date}} ; d’ici là, ce qui n’est pas encore indexé se trouve par ses mots.",
    rate: "Cela avance lentement, car ce serveur limite les jetons par minute.",
    providerDown: "Le modèle de vectorisation ou son fournisseur ne répond pas. Cela reprend tout seul dès qu’il répond.",
    modelPreparing: "Le modèle de vectorisation est encore en cours de chargement. Cela démarre tout seul.",
    sidecarDown: "Le lecteur de PDF ne répond pas. Cela reprend tout seul dès qu’il répond.",
    nextCheck: "Cela reprend à la prochaine vérification du lecteur, dans les 15 minutes.",
    retry: "La dernière tentative a échoué. Le serveur réessaie tout seul.",
    unauthorised: "Le serveur du lecteur a refusé le mot de passe ; ce lecteur n’est donc plus vérifié.",
    outOfSpace: "Votre espace de stockage est plein ; le reste de ce lecteur n’est donc pas indexé.",
    turn: "En attente de son tour.",
  },
  page: {
    intro: "Ce que le serveur fait encore pour vos coffres. Vous pouvez partir : cela continue sans vous.",
    offline: "Hors ligne, cette page ne peut pas demander au serveur ce qu’il fait.",
    emptyTitle: "Rien n’est en cours",
    empty: "Toutes vos notes et tous vos PDF sont indexés.",
    left: "reste {{n}}",
    of: "{{done}} sur {{total}}",
    pages: "Page {{done}} sur {{total}}",
    showQueue: "Afficher la file",
    showFailed: "Afficher lesquels",
    hide: "Masquer les fichiers",
    now: "maintenant",
    more: "et {{n}} de plus",
    queueEmpty: "La file est vide.",
    retry: "Réessayer",
    driveSettings: "Ouvrir les réglages du lecteur",
    review: "Relire le brouillon",
    openNote: "Ouvrir la note",
  },
  side: {
    working: "Travail en arrière-plan",
    needs_one: "{{n}} tâche de fond demande votre attention",
    needs_many: "{{n}} tâches de fond demandent votre attention",
    needs_other: "{{n}} tâches de fond demandent votre attention",
  },
} satisfies Messages<typeof en>;
