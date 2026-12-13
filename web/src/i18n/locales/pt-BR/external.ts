// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/external";

export default {
  addFrom: {
    title: "Adicionar de",
    titleOne: "Adicionar de {{source}}",
    into: "Em {{folder}}",
    source: "Fonte",
  },
  zotero: {
    search: "Pesquise na sua biblioteca do Zotero ou cole um link, uma chave ou um DOI",
    library: "Biblioteca",
    myLibrary: "Minha biblioteca",
    collection: "Coleção",
    allItems: "Todos os itens",
    annotated: "Só anotados",
    pdf: "PDF",
    noPdf: "Sem PDF",
    annotations_one: "{{n}} anotação",
    annotations_many: "{{n}} de anotações",
    annotations_other: "{{n}} anotações",
    direct: "Adicionado como você informou",
    already: "Já está em <note>{{path}}</note>",
    joins: "Já está em <note>{{path}}</note> ({{name}} adicionou): suas anotações se juntam a ele",
    joinsUnnamed: "Já está em <note>{{path}}</note>: suas anotações se juntam a ele",
    private_one: "{{n}} das suas anotações está marcada como privada no Zotero: ela fica fora deste cofre compartilhado.",
    private_many: "{{n}} das suas anotações estão marcadas como privadas no Zotero: elas ficam fora deste cofre compartilhado.",
    private_other: "{{n}} das suas anotações estão marcadas como privadas no Zotero: elas ficam fora deste cofre compartilhado.",
    connect: "Conecte primeiro sua biblioteca do Zotero: <settings>Configurações › Zotero</settings>. Sem ela, você pode ler todos os itens do Zotero deste cofre.",
    none: "Nada nesta biblioteca corresponde.",
    selected: "Selecionados",
    add: "Adicionar itens",
    addN_one: "Adicionar {{n}} item",
    addN_many: "Adicionar {{n}} de itens",
    addN_other: "Adicionar {{n}} itens",
    added: "Adicionado como <note>{{path}}</note>",
    outcomes: "O que aconteceu com eles",
    tooMany: "No máximo {{max}} de uma vez.",
  },
  movesNeedConnection: "Precisa de conexão: os links para ele são atualizados no servidor.",
} satisfies Messages<typeof en>;
