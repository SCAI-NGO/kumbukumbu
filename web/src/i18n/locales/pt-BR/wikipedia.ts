// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/wikipedia";

export default {
  add: {
    title: "Adicionar artigos",
    search: "Pesquisar na Wikipédia ou colar um link",
    languages: "Seus idiomas da Wikipédia: {{names}}",
    direct: "Adicionado como você informou",
    meanings: "Vários significados: mostrar",
    already: "Já está em <note>{{path}}</note>",
    add_one: "Adicionar {{n}} artigo",
    add_many: "Adicionar {{n}} de artigos",
    add_other: "Adicionar {{n}} artigos",
    added: "Adicionado como <note>{{path}}</note>",
    none: "Nada encontrado na Wikipédia nos seus idiomas.",
    into: "Em {{folder}}",
    selected: "Selecionados",
    outcomes: "O que aconteceu com eles",
    tooMany: "No máximo {{max}} de uma vez.",
  },
  article: {
    label: "Artigo da Wikipédia",
    source: "Wikipédia",
    language: "Idioma exibido",
    asOf: "em {{date}}",
    licence: "CC BY-SA",
    newer: "Mais recente na Wikipédia: {{names}}",
    gained: "agora também em {{names}}",
    update: "Atualizar",
    updated: "Atualizado.",
    writeAbout: "Escrever sobre isto",
    open: "Abrir na Wikipédia",
    notEdited: "Artigos da Wikipédia não são editados aqui.",
    attribution: "Da Wikipédia, “{{title}}”, CC BY-SA 4.0 · <site>original</site>",
  },
  languages: {
    title: "Idiomas da Wikipédia",
    lead: "Os artigos aparecem no primeiro dos seus idiomas que tiverem. Sua escolha vale em todos os dispositivos.",
    find: "Encontrar um idioma",
    chosen: "Seus idiomas, em ordem",
    others: "Mais idiomas",
    up: "Mover {{name}} para cima",
    down: "Mover {{name}} para baixo",
    limit: "Escolha de 1 a {{max}} idiomas.",
    position: "{{name}}, {{at}} de {{total}}",
  },
} satisfies Messages<typeof en>;
