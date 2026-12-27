// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Esta nota vai para {{provider}}",
    picture: "Esta imagem vai para {{provider}}",
    pdf: "Este PDF vai para {{provider}}",
    dictate: "O que você diz vai para {{provider}}",
  },
  ai: "O provedor recebe aquilo em que uma ação de IA trabalha: a nota, a imagem ou as páginas do PDF e, quando a ação precisa deles, as notas vinculadas que você escolher e seus glossários. Nunca o cofre inteiro.",
  voice: "O provedor recebe o texto lido em voz alta para você e, quando você dita, o que você diz.",
  terms: "Por quanto tempo {{provider}} guarda isso, e para quê, é definido pelos termos dele, não pelo Kumbu².",
  once: "O Kumbu² pergunta uma vez por provedor.",
  notNow: "Agora não",
  notSent: "Nada foi enviado.",
  ownKey: {
    ai: "Com a sua chave, aquilo em que uma ação de IA trabalha vai para {{provider}}, sob o contrato que você tem com esse provedor.",
    voice: "Com a sua chave, o texto lido em voz alta e o que você dita vão para {{provider}}, sob o contrato que você tem com esse provedor.",
    search: "Com a sua chave, o texto dos cofres para os quais você a escolher e suas buscas neles vão para {{provider}}, sob o contrato que você tem com esse provedor.",
  },
  agents: "O que um agente lê vai para a empresa por trás da IA dele, sob os termos que você tem com ela. Dê a ele só os cofres de que precisa.",
  vault: {
    ready: "Uma busca por significado melhor está pronta. Para ela, o texto de cada seção de <em>{{vault}}</em> é enviado para <em>{{provider}}</em>, agora e a cada alteração, assim como o que você busca.",
    keep: "Manter neste servidor",
    there: "A busca por significado em <em>{{vault}}</em> roda em <em>{{provider}}</em>, conforme a configuração deste servidor: o texto de cada seção é enviado para lá, agora e a cada alteração, assim como o que você busca.",
    allRight: "Tudo bem",
    back: "Usar este servidor",
  },
} satisfies Messages<typeof en>;
