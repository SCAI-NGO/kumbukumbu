// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/legal";

export default {
  imprint: "Aviso legal",
  privacy: "Privacidad",
  label: "Información legal",
  title: "Aviso legal y privacidad",
  none: "Este servidor no muestra aviso legal ni declaración de privacidad.",
  back: "Volver a Kumbu²",
  noBanner: "Sin aviso de cookies: Kumbu² solo guarda lo que necesita para funcionar, sin analítica ni rastreo.",
} satisfies Messages<typeof en>;
