// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Notas com a tag #{{tag}}",
  },
  rename: {
    action: "Renomear #{{tag}}…",
    button: "Renomear tag…",
    title: "Renomear #{{tag}}",
    inVault: "No cofre {{vault}}: cada #{{tag}} e cada tag aninhada abaixo dela, no texto e nas propriedades.",
    newName: "Novo nome",
    invalid: "Uma tag é feita de letras, dígitos, _, - e /, sem espaços, e não só de dígitos.",
    same: "Esse já é o nome dela; nada mudaria.",
    merges: "#{{tag}} já existe: as duas viram uma só.",
    looking: "Procurando as linhas que serão alteradas…",
    none: "Nenhuma nota em {{vault}} tem #{{tag}}.",
    tags_one: "{{count}} tag",
    tags_many: "{{count}} tags",
    tags_other: "{{count}} tags",
    found_one: "{{tags}} em {{count}} nota",
    found_many: "{{tags}} em {{count}} notas",
    found_other: "{{tags}} em {{count}} notas",
    notes: "Linhas alteradas",
    lineBecomes: "Linha {{line}}: “{{before}}” vira “{{after}}”",
    lineGoes: "Linha {{line}}: “{{before}}” sai, a lista já tem a tag",
    leftOut: "Mantidas como estão:",
    reason: {
      structural: "só quem pode fazer a manutenção do cofre altera o quadro dele",
      frontmatter: "as propriedades escrevem as tags de um jeito que não dá para alterar com segurança; altere-as manualmente",
    },
    submit: "Renomear",
    renamed_one: "Renomeado: {{renamed}} em {{count}} nota",
    renamed_many: "Renomeado: {{renamed}} em {{count}} notas",
    renamed_other: "Renomeado: {{renamed}} em {{count}} notas",
    changedSince: "Nada foi renomeado: {{notes}} mudou desde a pré-visualização. Aqui está a pré-visualização de novo.",
    expired: "Nada foi renomeado: a pré-visualização expirou ou já foi usada. Aqui está a pré-visualização de novo.",
    failed: "{{error}} Aqui está a pré-visualização de novo.",
  },
} satisfies Messages<typeof en>;
