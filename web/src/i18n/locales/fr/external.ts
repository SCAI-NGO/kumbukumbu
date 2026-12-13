// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Ajouter depuis",
    titleOne: "Ajouter depuis {{source}}",
    into: "Dans {{folder}}",
    source: "Provenance",
  },
  zotero: {
    search: "Chercher dans votre bibliothèque Zotero, ou coller un lien, une clé ou un DOI",
    library: "Bibliothèque",
    myLibrary: "Ma bibliothèque",
    collection: "Collection",
    allItems: "Tous les documents",
    annotated: "Annotés seulement",
    pdf: "PDF",
    noPdf: "Pas de PDF",
    annotations_one: "{{n}} annotation",
    annotations_many: "{{n}} d'annotations",
    annotations_other: "{{n}} annotations",
    direct: "Ajouté tel que vous l'avez donné",
    already: "Déjà dans <note>{{path}}</note>",
    joins: "Déjà dans <note>{{path}}</note> ({{name}} l'a ajouté) : vos annotations s'y joignent",
    joinsUnnamed: "Déjà dans <note>{{path}}</note> : vos annotations s'y joignent",
    private_one: "{{n}} de vos annotations est marquée privée dans Zotero : elle reste hors de ce coffre partagé.",
    private_many: "{{n}} de vos annotations sont marquées privées dans Zotero : elles restent hors de ce coffre partagé.",
    private_other: "{{n}} de vos annotations sont marquées privées dans Zotero : elles restent hors de ce coffre partagé.",
    connect: "Connectez d'abord votre bibliothèque Zotero : <settings>Réglages › Zotero</settings>. Vous pouvez lire sans elle chaque document Zotero de ce coffre.",
    none: "Rien dans cette bibliothèque ne correspond.",
    selected: "Sélection",
    add: "Ajouter des documents",
    addN_one: "Ajouter {{n}} document",
    addN_many: "Ajouter {{n}} de documents",
    addN_other: "Ajouter {{n}} documents",
    added: "Ajouté comme <note>{{path}}</note>",
    outcomes: "Ce qu'il en est",
    tooMany: "{{max}} au plus à la fois.",
  },
  movesNeedConnection: "Nécessite une connexion : les liens vers lui sont mis à jour sur le serveur.",
} satisfies Messages<typeof en>;
