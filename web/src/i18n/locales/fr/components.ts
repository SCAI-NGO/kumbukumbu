// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Ouverture de vos notes…",
  },
  passwordPrompt: {
    title: "Confirmez votre mot de passe",
    text: "Vous n’avez pas saisi votre mot de passe sur cet appareil depuis un moment. Saisissez-le à nouveau pour continuer.",
    confirm: "Confirmer",
  },
  passwordField: {
    show: "Afficher le mot de passe",
    hide: "Masquer le mot de passe",
    policy: "Au moins 12 caractères, et pas l’un des mots de passe les plus courants.",
    weakest: "Un nom d’utilisateur et un mot de passe sont moins sûrs que GitHub avec une clé d’accès sans mot de passe (passkey) ; ces options viendront plus tard.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Laisser 7 jours aux membres</b> : il reste en lecture seule pour ses membres pendant 7 jours, afin qu’ils puissent exporter ce dont ils ont besoin, puis il est supprimé.",
    giveMembers_many: "<b>Laisser 7 jours aux membres</b> : chacun reste en lecture seule pour ses membres pendant 7 jours, afin qu’ils puissent exporter ce dont ils ont besoin, puis il est supprimé.",
    giveMembers_other: "<b>Laisser 7 jours aux membres</b> : chacun reste en lecture seule pour ses membres pendant 7 jours, afin qu’ils puissent exporter ce dont ils ont besoin, puis il est supprimé.",
    deleteNow_one: "<b>Le supprimer pour tous maintenant</b> : il est supprimé immédiatement, et chaque membre est informé que le propriétaire l’a supprimé.",
    deleteNow_many: "<b>Les supprimer pour tous maintenant</b> : chacun est supprimé immédiatement, et chaque membre est informé que le propriétaire l’a supprimé.",
    deleteNow_other: "<b>Les supprimer pour tous maintenant</b> : chacun est supprimé immédiatement, et chaque membre est informé que le propriétaire l’a supprimé.",
  },
  toast: {
    dismiss: "Ignorer",
  },
  sheet: {
    close: "Fermer {{title}}",
  },
  confirmTyped: {
    password: "Votre mot de passe",
    typeWord: "Saisissez <word>{{word}}</word> pour confirmer",
  },
  listFilter: {
    all: "Tous",
    status: "Statut",
    showing: "{{shown}} sur {{total}} affichés",
    showAll: "Tout afficher",
    noMatch: "Aucun résultat parmi les {{noun}}.",
  },
  list: {
    search: "Rechercher parmi les {{things}}",
    filters: "Filtres",
    noMatch: "Aucun résultat pour « {{query}} » parmi les {{things}}.",
    earlier_one: "{{count}} plus ancien",
    earlier_many: "{{count}} plus anciens",
    earlier_other: "{{count}} plus anciens",
    pages: "Pages",
    range: "{{from}}–{{to}} sur {{total}}",
    previousPage: "Page précédente",
    nextPage: "Page suivante",
    actions: "Actions",
    actionsFor: "Actions pour {{title}}",
    removeQuestion: "{{label}} ?",
  },
  recoveryKey: {
    lock: "Enregistrez d’abord la clé de récupération",
    file: "Clé de récupération Kumbu²\n\n{{key}}\n\nConservez-la en lieu sûr, par exemple dans un gestionnaire de mots de passe, et pas sur cet appareil.\nAvec votre nom d’utilisateur, elle permet de définir un nouveau mot de passe et d’ouvrir vos notes : quiconque possède les deux a accès à votre compte.\nElle n’est affichée qu’une seule fois : Kumbu² ne peut pas l’afficher à nouveau.\n",
    lead: "Elle n’est affichée que maintenant. Si vous oubliez votre mot de passe, cette clé est le seul moyen de retrouver vos notes : personne ne peut la réinitialiser pour vous, pas même un administrateur.",
    label: "Clé de récupération",
    download: "Télécharger",
    copyAgain: "Copier à nouveau",
    copyFailed: "La copie n’a pas fonctionné. Sélectionnez la clé et copiez-la à la main, ou téléchargez-la.",
    stored: "J’ai conservé ma clé de récupération en lieu sûr, par exemple dans un gestionnaire de mots de passe.",
    first: "Téléchargez ou copiez d’abord la clé.",
    leaveTitle: "Vous n’avez pas enregistré votre clé de récupération",
    leaveText: "Sans elle, un mot de passe oublié signifie que vos notes sont perdues. Vous ne reverrez plus cette clé.",
  },
  leave: {
    stay: "Rester",
    leave: "Partir sans elle",
  },
  appError: {
    pageTitle: "Cette page ne s’est pas chargée",
    loadTitle: "Le chargement a échoué",
    updated: "Kumbu² a peut-être été mis à jour entre-temps. Recharger la page suffit généralement.",
    reload: "Recharger",
    openVaults: "Ouvrir les coffres",
    blockFailed: "Ce bloc n’a pas pu être affiché. Le reste de la note est intact, et le mode écriture montre le texte du bloc.",
  },
} satisfies Messages<typeof en>;
