// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/tasks";

export default {
  page: {
    title: "Tareas",
    things: "tareas",
    loading: "Leyendo tus tareas…",
    needsConnection: "Tus tareas se leen en el servidor. Volverán a aparecer cuando vuelvas a estar en línea.",
    empty: "No hay tareas abiertas. Cada línea como «- [ ] Llamar al banco» en una nota aparece aquí.",
    emptyVault: "No hay tareas abiertas en {{vault}}.",
    vaults: "Bóvedas",
    allVaults: "Todas las bóvedas",
    noDate_one: "Sin fecha · {{count}}",
    noDate_many: "Sin fecha · {{count}}",
    noDate_other: "Sin fecha · {{count}}",
    ticked: "Hecha: {{title}}",
  },
  groups: { overdue: "Vencidas", today: "Hoy", week: "Próximos 7 días", later: "Más adelante", noDate: "Sin fecha" },
  meta: {
    due: "vence {{day}}",
    scheduled: "programada {{day}}",
    starts: "empieza {{day}}",
    repeats: "se repite {{rule}}",
    priority: { highest: "prioridad máxima", high: "prioridad alta", medium: "prioridad media", low: "prioridad baja", lowest: "prioridad mínima" },
  },
  day: { label: "Tareas" },
  whatsOn: { title: "Tareas", all: "Todas las tareas" },
} satisfies Messages<typeof en>;
