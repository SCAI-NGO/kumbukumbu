// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/python";

export default {
  bar: {
    stopped: "Python se ha detenido: las variables se han perdido.",
    unavailable: {
      off: "Python no está disponible aquí: está desactivado en este servidor.",
      browser: "Python no está disponible aquí: este navegador no puede ejecutarlo.",
    },
    unavailableBecause: "Python no está disponible aquí: {{reason}}",
    failed: "Error",
    failedWith: "Error: {{name}}",
    running: "En ejecución",
    waiting: "En espera",
    loading: "Cargando Python…",
    stoppedShort: "Detenido",
    finished: "Terminado en {{seconds}} s",
    stop: "Detener",
    run: "Ejecutar",
    restart: "Reiniciar",
    preview: "<strong>Versión preliminar.</strong> Python se ejecuta en tu navegador. <feedback>Cuéntanos qué necesitas</feedback>",
    waitingBefore: "Esperando al bloque anterior…",
    loadingOnce: "Cargando Python (30 MB, una sola vez)…",
    runningFor: "En ejecución… {{seconds}} s",
    took: "{{seconds}} s",
  },
  block: {
    label: "Bloque de Python {{number}}",
    keepFailed: "No se ha podido guardar la salida. Inténtalo de nuevo.",
    keep: "Guardar salida",
    clear: "Borrar",
    kept: "Salida guardada debajo del bloque.",
    conflict: "Cambiado en otro lugar: se muestra la versión más reciente; vuelve a pulsar.",
    code: "Código",
    ran: "Ejecutado {{time}}",
    keptOutput: "Salida guardada",
    keptRan: "ejecutado {{time}}",
  },
  output: {
    label: "Salida del bloque",
    caption_one: "Tabla {{number}} del bloque, {{n}} fila",
    caption_many: "Tabla {{number}} del bloque, {{n}} filas",
    caption_other: "Tabla {{number}} del bloque, {{n}} filas",
    showingRows: "Se muestran {{rows}} de {{totalRows}} filas",
    showingColumns: "Se muestran {{columns}} de {{totalColumns}} columnas",
    showingBoth: "Se muestran {{rows}} de {{totalRows}} filas y {{columns}} de {{totalColumns}} columnas",
  },
  editor: {
    label: "Código Python",
  },
} satisfies Messages<typeof en>;
