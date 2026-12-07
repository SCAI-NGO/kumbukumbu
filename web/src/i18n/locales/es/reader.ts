// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/reader";

export default {
  snapshot: "Instantánea del {{when}}",
  loading: "Cargando…",
  off: "En este servidor no se pueden leer notas publicadas.",
  busy: "Demasiados intentos; espera un minuto y vuelve a intentarlo.",
  failed: "No se ha podido cargar la nota; inténtalo más tarde.",
  copyFailed: "No se ha podido copiar. Selecciona el texto y cópialo a mano.",
  contents: "Contenido",
  copyMarkdown: "Copiar como Markdown",
  aiLink: {
    label: "Enlace para tu IA",
    valid: "Válido hasta las {{time}}. Hasta entonces, cualquiera con este enlace puede leer esta nota: es para que una IA la obtenga, no para publicarlo en un chat.",
    none: "No se ha podido crear el enlace: vuelve a abrir el enlace de la nota.",
    failed: "No se ha podido crear el enlace; inténtalo más tarde.",
  },
  form: {
    label: "Leer una nota publicada",
    enterCode: "Introduce el código que te dieron",
    wrong: "Este código no abre ninguna nota publicada.",
    read: "Leer",
  },
  password: {
    label: "Contraseña de esta nota",
    enter: "Esta nota pide una contraseña. Introduce la que te dieron.",
    wrong: "Esta contraseña no abre la nota.",
  },
  diagram: {
    tooLarge: "Este diagrama es demasiado grande para dibujarlo aquí.",
    draw: "Dibujar diagrama",
    drawing: "Dibujando el diagrama…",
    failed: "Este diagrama no se puede dibujar: {{reason}}",
    unavailable: "Ahora mismo no se pueden dibujar diagramas.",
    notShown: "no se ha podido mostrar la imagen.",
    hideSource: "Ocultar código fuente",
    showSource: "Mostrar código fuente",
    fit: "Ajustar",
    fullSize: "Tamaño completo",
    alt: "Diagrama",
    altOfType: "Diagrama ({{type}})",
  },
} satisfies Messages<typeof en>;
