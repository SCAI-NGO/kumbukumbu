// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/published";

export default {
  title: "Publicadas",
  things: "notas publicadas",
  lead: "As notas dos seus cofres que qualquer pessoa com o link pode ler, como estavam quando a cópia foi feita.",
  off: "A publicação está desativada neste servidor, então os links não mostram nada até que ela seja reativada. Cancelar a publicação continua funcionando.",
  empty: "As notas que você publicar aparecem aqui, com os links.",
  copyFailed: "Não foi possível copiar o link.",
  snapshot: "cópia de {{when}}",
  linked_one: "{{n}} nota vinculada",
  linked_many: "{{n}} notas vinculadas",
  linked_other: "{{n}} notas vinculadas",
  by: "por “{{name}}”",
  openNote: "Abrir nota",
  openPublic: "Abrir página pública",
  compare: "Comparar com a cópia",
  unpublish: "Cancelar publicação…",
  changed: "Alterada",
  updateCopy: "Atualizar cópia",
  copyLink: "Copiar link",
  autoOn: "atualiza automaticamente",
  autoTurnOn: "Atualizar automaticamente",
  autoOff: "Parar de atualizar automaticamente",
} satisfies Messages<typeof en>;
