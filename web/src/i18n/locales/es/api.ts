// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/api";

export default {
  error: {
    passwordRequired: "Esto necesita tu contraseña, así que no se ha hecho nada.",
    unreachable: "No se puede contactar con el servidor ahora mismo. Inténtalo de nuevo en un momento.",
    unexpected: "Algo ha ido mal. Inténtalo de nuevo.",
    server: "Algo ha fallado en el servidor. Inténtalo de nuevo en un momento.",
    fault: "Algo ha fallado en el servidor (fallo {{fault}}). Inténtalo de nuevo; si vuelve a pasar, da este número de fallo a tu administrador.",
  },
  storage: {
    free: "Vacía la papelera o pide más espacio a tu administrador.",
    freeWithArchive: "Vacía la papelera o el archivo, o pide más espacio a tu administrador.",
    full: "Tu almacenamiento está lleno. {{free}}",
    fullOf: "Tu almacenamiento está lleno ({{limit}}). {{free}}",
  },
  writer: {
    you: "Tú",
    device: "Tú en Obsidian ({{device}})",
    agent: "Agente {{writer}}",
    agentOfAnother: "Agente de otro usuario",
    agentOfFormer: "Agente de un antiguo miembro",
  },
  counts: {
    changed_one: "{{count}} modificado",
    changed_many: "{{count}} modificados",
    changed_other: "{{count}} modificados",
    added_one: "{{count}} añadido",
    added_many: "{{count}} añadidos",
    added_other: "{{count}} añadidos",
    renamed_one: "{{count}} renombrado",
    renamed_many: "{{count}} renombrados",
    renamed_other: "{{count}} renombrados",
    deleted_one: "{{count}} eliminado",
    deleted_many: "{{count}} eliminados",
    deleted_other: "{{count}} eliminados",
    restored_one: "{{count}} restaurado",
    restored_many: "{{count}} restaurados",
    restored_other: "{{count}} restaurados",
    folders_one: "{{count}} carpeta",
    folders_many: "{{count}} carpetas",
    folders_other: "{{count}} carpetas",
  },
  publications: {
    changed: "Algo ha cambiado en la bóveda: revisa la lista de nuevo.",
  },
  refusal: {
    closing: "{{vault}} es de solo lectura: su propietario eliminó su cuenta y la bóveda se está cerrando.",
    ownerInactive: "{{vault}} es de solo lectura mientras la cuenta de su propietario esté desactivada.",
    readOnly: "Solo puedes leer {{vault}}.",
    structural: "Solo quienes pueden mantener {{vault}} pueden cambiar las columnas de su tablero.",
    protected: "{{name}} es de solo lectura.",
  },
  protection: {
    readOnly: "Solo lectura",
    byYou: "Solo lectura, por ti",
    byOwner: "Solo lectura, por su propietario",
    vaultByYou: "{{vault}} es de solo lectura, por ti",
    vaultByOwner: "{{vault}} es de solo lectura, por su propietario",
    marked: "Marcado como solo lectura",
    cleared: "Ya no es de solo lectura",
    notForAi: {
      label: "No para IA",
      byYou: "No para IA, por ti: oculto a tus agentes",
      byYouAll: "No para IA, por ti: oculto a todos los agentes",
      byOwner: "No para IA, por su propietario: oculto a todos los agentes",
      hint: "Ocultar a los agentes: no lo ven ni lo cambian",
      marked: "Oculto a los agentes",
      cleared: "Los agentes vuelven a verlo",
    },
  },
  owner: {
    gone: "El propietario",
  },
  duplicate: {
    tooMany: "Ya hay 99 copias de {{name}}; cambia el nombre de una e inténtalo de nuevo.",
  },
} satisfies Messages<typeof en>;
