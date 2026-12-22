// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Yo", whatsOn: "Agenda", tasks: "Tareas", published: "Publicadas", callouts: "Callouts", proposals: "Cambios de agentes", accessHistory: "Historial de accesos", activity: "Actividad", jobs: "Tareas en segundo plano" },
  access: {
    noLongerShared: "Ya no se comparte contigo",
    vaults: "Bóvedas",
    allVaults: "Todas las bóvedas",
    titleAll: "Historial de accesos",
    title: "Accesos",
    things: "eventos",
    empty: "Aquí aparece quién se une a {{vault}}, quién la deja o quién cambia de rol en ella.",
    emptyAll: "Aquí aparece quién se une a una bóveda compartida, quién la deja o quién cambia de rol en ella.",
  },
} satisfies Messages<typeof en>;
