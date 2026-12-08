// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/present";

export default {
  label: "Apresentação",
  nothing: "Esta nota não tem nada para apresentar.",
  previous: "Slide anterior",
  next: "Próximo slide",
  end: "Encerrar apresentação",
  position: "{{at}} / {{of}}",
} satisfies Messages<typeof en>;
