// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Cette action nécessite votre mot de passe ; rien n’a été fait.",
    unreachable: "Le serveur est injoignable pour le moment. Réessayez dans un instant.",
    unexpected: "Une erreur s’est produite. Réessayez.",
    server: "Une erreur s’est produite sur le serveur. Réessayez dans un instant.",
    fault: "Une erreur s’est produite sur le serveur (erreur {{fault}}). Réessayez ; si cela se reproduit, communiquez ce numéro d’erreur à votre administrateur.",
  },
  storage: {
    free: "Videz la corbeille ou demandez plus d’espace à votre administrateur.",
    freeWithArchive: "Videz la corbeille ou l’archive, ou demandez plus d’espace à votre administrateur.",
    full: "Votre espace de stockage est plein. {{free}}",
    fullOf: "Votre espace de stockage est plein ({{limit}}). {{free}}",
  },
  writer: {
    you: "Vous",
    device: "Vous dans Obsidian ({{device}})",
    agent: "Agent {{writer}}",
    agentOfAnother: "Agent d’un autre utilisateur",
    agentOfFormer: "Agent d’un ancien membre",
  },
  counts: {
    changed_one: "{{count}} modifié",
    changed_many: "{{count}} modifiés",
    changed_other: "{{count}} modifiés",
    added_one: "{{count}} ajouté",
    added_many: "{{count}} ajoutés",
    added_other: "{{count}} ajoutés",
    renamed_one: "{{count}} renommé",
    renamed_many: "{{count}} renommés",
    renamed_other: "{{count}} renommés",
    deleted_one: "{{count}} supprimé",
    deleted_many: "{{count}} supprimés",
    deleted_other: "{{count}} supprimés",
    restored_one: "{{count}} restauré",
    restored_many: "{{count}} restaurés",
    restored_other: "{{count}} restaurés",
    folders_one: "{{count}} dossier",
    folders_many: "{{count}} dossiers",
    folders_other: "{{count}} dossiers",
  },
  publications: {
    changed: "Quelque chose a changé dans le coffre : vérifiez à nouveau la liste.",
  },
  refusal: {
    closing: "{{vault}} est en lecture seule : son propriétaire a supprimé son compte, et le coffre va fermer.",
    ownerInactive: "{{vault}} est en lecture seule tant que le compte de son propriétaire est désactivé.",
    readOnly: "Vous pouvez seulement lire {{vault}}.",
    structural: "Seules les personnes autorisées à gérer {{vault}} peuvent modifier les colonnes de son tableau.",
    protected: "{{name}} est en lecture seule.",
  },
  protection: {
    readOnly: "Lecture seule",
    byYou: "Lecture seule, par vous",
    byOwner: "Lecture seule, par son propriétaire",
    vaultByYou: "{{vault}} est en lecture seule, par vous",
    vaultByOwner: "{{vault}} est en lecture seule, par son propriétaire",
    marked: "Marqué en lecture seule",
    cleared: "N'est plus en lecture seule",
    notForAi: {
      label: "Pas pour l’IA",
      byYou: "Pas pour l’IA, par vous : caché à vos agents",
      byYouAll: "Pas pour l’IA, par vous : caché à tous les agents",
      byOwner: "Pas pour l’IA, par son propriétaire : caché à tous les agents",
      hint: "Cacher aux agents : ils ne le voient ni ne le modifient",
      marked: "Caché aux agents",
      cleared: "Les agents le voient de nouveau",
    },
  },
  owner: {
    gone: "Le propriétaire",
  },
  duplicate: {
    tooMany: "Il existe déjà 99 copies de {{name}} ; renommez-en une et réessayez.",
  },
} satisfies Messages<typeof en>;
