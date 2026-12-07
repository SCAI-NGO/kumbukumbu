// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "Kumbu² no ha podido cargar la versión {{version}}. Recarga la página o pregunta a tu administrador.",
    dismiss: "Descartar",
    label: "Actualización",
    available: "Kumbu² {{version}} está disponible",
    update: "Actualizar",
    updatedLabel: "Actualizado",
    updated: "Actualizado a {{version}}",
  },
  installHint: { label: "Instala Kumbu² como app", how: "Cómo", notNow: "Ahora no" },
} satisfies Messages<typeof en>;
