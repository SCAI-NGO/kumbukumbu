// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tags";

export default {
  chip: {
    notesTagged: "Notas con la etiqueta #{{tag}}",
  },
  rename: {
    action: "Renombrar #{{tag}}…",
    button: "Renombrar etiqueta…",
    title: "Renombrar #{{tag}}",
    inVault: "En la bóveda {{vault}}: cada #{{tag}} y cada etiqueta anidada bajo ella, en el texto y en el frontmatter.",
    newName: "Nuevo nombre",
    invalid: "Una etiqueta son letras, dígitos, _, - y / sin espacios, y no solo dígitos.",
    same: "Ya se llama así; no cambiaría nada.",
    merges: "#{{tag}} ya existe: las dos pasan a ser una.",
    looking: "Buscando las líneas que cambian…",
    none: "Ninguna nota de {{vault}} lleva #{{tag}}.",
    tags_one: "{{count}} etiqueta",
    tags_many: "{{count}} etiquetas",
    tags_other: "{{count}} etiquetas",
    found_one: "{{tags}} en {{count}} nota",
    found_many: "{{tags}} en {{count}} notas",
    found_other: "{{tags}} en {{count}} notas",
    notes: "Líneas cambiadas",
    lineBecomes: "Línea {{line}}: «{{before}}» pasa a ser «{{after}}»",
    lineGoes: "Línea {{line}}: «{{before}}» desaparece, la lista ya tiene la etiqueta",
    leftOut: "Se quedan como están:",
    reason: {
      structural: "solo quien puede mantener la bóveda cambia su tablero",
      frontmatter: "su frontmatter escribe las etiquetas de un modo que no se puede cambiar con seguridad; cámbialas a mano",
    },
    submit: "Renombrar",
    renamed_one: "{{renamed}} renombradas en {{count}} nota",
    renamed_many: "{{renamed}} renombradas en {{count}} notas",
    renamed_other: "{{renamed}} renombradas en {{count}} notas",
    changedSince: "No se ha renombrado nada: {{notes}} ha cambiado desde la vista previa. Aquí tienes de nuevo la vista previa.",
    expired: "No se ha renombrado nada: la vista previa había caducado o ya se había usado. Aquí tienes de nuevo la vista previa.",
    failed: "{{error}} Aquí tienes de nuevo la vista previa.",
  },
} satisfies Messages<typeof en>;
