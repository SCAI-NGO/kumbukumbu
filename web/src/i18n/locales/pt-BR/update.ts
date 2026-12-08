// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/update";

export default {
  bar: {
    failed: "O Kumbu² não conseguiu carregar a versão {{version}}. Recarregue a página ou fale com o administrador.",
    dismiss: "Dispensar",
    label: "Atualização",
    available: "O Kumbu² {{version}} está disponível",
    update: "Atualizar",
    updatedLabel: "Atualizado",
    updated: "Atualizado para a versão {{version}}",
  },
  installHint: { label: "Instalar o Kumbu² como app", how: "Como", notNow: "Agora não" },
} satisfies Messages<typeof en>;
