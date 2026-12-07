// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/recent";

export default {
  title: "Cambios recientes",
  vaults: "Bóvedas",
  allVaults: "Todas las bóvedas",
  changes: "Cambios",
  things: "cambios",
  empty: "Aquí no ha cambiado nada últimamente.",
  loading: "Cargando…",
  findByFlag: "Buscar por marca",
  clear: "Borrar",
  groups: {
    today: "Hoy",
    yesterday: "Ayer",
    lastWeek: "La semana pasada",
    lastMonth: "El mes pasado",
    older: "Más antiguos",
  },
} satisfies Messages<typeof en>;
