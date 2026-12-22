// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Busca semântica",
    pdfText: "Lendo PDFs",
    driveIndex: "Indexando uma unidade",
    reEncryption: "Criptografando de novo",
    pdfNotes: "Transformando um PDF em notas",
    other: "Uma tarefa em segundo plano",
  },
  section: {
    needs: "Precisa de você",
    running: "Em andamento",
    waiting: "Aguardando",
    paused: "Em pausa",
  },
  reason: {
    failed: "Arquivos que não puderam ser indexados: {{n}}. Só são encontrados pelas palavras.",
    budget: "O orçamento deste mês para a busca semântica acabou. Continua sozinha em {{date}}; até lá, o que ainda não foi indexado é encontrado pelas palavras.",
    rate: "Avança devagar, porque este servidor limita os tokens por minuto.",
    providerDown: "O modelo de incorporação ou seu provedor não responde. Continua sozinha assim que responder.",
    modelPreparing: "O modelo de incorporação ainda está carregando. Começa sozinha.",
    sidecarDown: "O leitor de PDF não responde. Continua sozinha assim que responder.",
    nextCheck: "Continua na próxima verificação da unidade, em até 15 minutos.",
    retry: "A última tentativa falhou. O servidor tenta de novo sozinho.",
    unauthorised: "O servidor da unidade recusou a senha, então esta unidade não é mais verificada.",
    outOfSpace: "Seu armazenamento está cheio, então o restante desta unidade não é indexado.",
    turn: "Aguarda a sua vez.",
  },
  page: {
    intro: "O que o servidor ainda está fazendo pelos seus cofres. Pode sair: ele continua sem você.",
    offline: "Offline, esta página não pode perguntar ao servidor o que ele está fazendo.",
    emptyTitle: "Nada em andamento",
    empty: "Todas as suas notas e PDFs estão indexados.",
    left: "faltam {{n}}",
    of: "{{done}} de {{total}}",
    pages: "Página {{done}} de {{total}}",
    showQueue: "Mostrar a fila",
    showFailed: "Mostrar quais",
    hide: "Ocultar os arquivos",
    now: "agora",
    more: "e mais {{n}}",
    queueEmpty: "A fila está vazia.",
    retry: "Tentar de novo",
    driveSettings: "Abrir as configurações da unidade",
    review: "Revisar o rascunho",
    openNote: "Abrir a nota",
  },
  side: {
    working: "Trabalhando em segundo plano",
    needs_one: "{{n}} tarefa em segundo plano precisa de você",
    needs_many: "{{n}} tarefas em segundo plano precisam de você",
    needs_other: "{{n}} tarefas em segundo plano precisam de você",
  },
} satisfies Messages<typeof en>;
