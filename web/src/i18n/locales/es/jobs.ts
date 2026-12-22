// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/jobs";

export default {
  kind: {
    semanticSearch: "Búsqueda semántica",
    pdfText: "Leyendo PDF",
    driveIndex: "Indexando una unidad",
    reEncryption: "Volviendo a cifrar",
    pdfNotes: "Convirtiendo un PDF en notas",
    other: "Una tarea en segundo plano",
  },
  section: {
    needs: "Te necesita",
    running: "En curso",
    waiting: "En espera",
    paused: "En pausa",
  },
  reason: {
    failed: "Archivos que no se pudieron indexar: {{n}}. Solo se encuentran por sus palabras.",
    budget: "El presupuesto de este mes para la búsqueda semántica se ha agotado. Sigue por sí sola el {{date}}; hasta entonces, lo que aún no está indexado se encuentra por sus palabras.",
    rate: "Avanza despacio, porque este servidor limita los tokens por minuto.",
    providerDown: "El modelo de incrustación o su proveedor no responde. Sigue por sí sola en cuanto responda.",
    modelPreparing: "El modelo de incrustación aún se está cargando. Empieza por sí sola.",
    sidecarDown: "El lector de PDF no responde. Sigue por sí sola en cuanto responda.",
    nextCheck: "Sigue en la próxima comprobación de la unidad, en un máximo de 15 minutos.",
    retry: "El último intento falló. El servidor lo intenta de nuevo por sí solo.",
    unauthorised: "El servidor de la unidad rechazó la contraseña, así que esta unidad ya no se comprueba.",
    outOfSpace: "Tu almacenamiento está lleno, así que el resto de esta unidad no se indexa.",
    turn: "Espera su turno.",
  },
  page: {
    intro: "Lo que el servidor aún hace por tus bóvedas. Puedes irte: sigue sin ti.",
    offline: "Sin conexión, esta página no puede preguntar al servidor qué está haciendo.",
    emptyTitle: "No hay nada en curso",
    empty: "Todas tus notas y PDF están indexados.",
    left: "quedan {{n}}",
    of: "{{done}} de {{total}}",
    pages: "Página {{done}} de {{total}}",
    showQueue: "Mostrar la cola",
    showFailed: "Mostrar cuáles",
    hide: "Ocultar los archivos",
    now: "ahora",
    more: "y {{n}} más",
    queueEmpty: "La cola está vacía.",
    retry: "Intentar de nuevo",
    driveSettings: "Abrir los ajustes de la unidad",
    review: "Revisar el borrador",
    openNote: "Abrir la nota",
  },
  side: {
    working: "Trabajando en segundo plano",
    needs_one: "{{n}} tarea en segundo plano te necesita",
    needs_many: "{{n}} tareas en segundo plano te necesitan",
    needs_other: "{{n}} tareas en segundo plano te necesitan",
  },
} satisfies Messages<typeof en>;
