// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/components";

export default {
  opening: {
    lead: "Abriendo tus notas…",
  },
  passwordPrompt: {
    title: "Confirma tu contraseña",
    text: "Hace tiempo que no introduces tu contraseña en este dispositivo. Vuelve a introducirla para continuar.",
    confirm: "Confirmar",
  },
  passwordField: {
    show: "Mostrar contraseña",
    hide: "Ocultar contraseña",
    policy: "Al menos 12 caracteres, y que no sea una de las contraseñas más comunes.",
    weakest: "Usuario y contraseña son menos seguros que GitHub con una passkey; esas opciones llegarán más adelante.",
  },
  sharedVaults: {
    giveMembers_one: "<b>Dar 7 días a los miembros</b>: queda en solo lectura para sus miembros durante 7 días, para que puedan exportar lo que necesiten, y después se elimina.",
    giveMembers_many: "<b>Dar 7 días a los miembros</b>: cada una queda en solo lectura para sus miembros durante 7 días, para que puedan exportar lo que necesiten, y después se elimina.",
    giveMembers_other: "<b>Dar 7 días a los miembros</b>: cada una queda en solo lectura para sus miembros durante 7 días, para que puedan exportar lo que necesiten, y después se elimina.",
    deleteNow_one: "<b>Eliminarla ahora para todos</b>: se elimina al instante y se avisa a cada miembro de que el propietario la ha eliminado.",
    deleteNow_many: "<b>Eliminarlas ahora para todos</b>: cada una se elimina al instante y se avisa a cada miembro de que el propietario la ha eliminado.",
    deleteNow_other: "<b>Eliminarlas ahora para todos</b>: cada una se elimina al instante y se avisa a cada miembro de que el propietario la ha eliminado.",
  },
  toast: {
    dismiss: "Descartar",
  },
  sheet: {
    close: "Cerrar {{title}}",
  },
  confirmTyped: {
    password: "Tu contraseña",
    typeWord: "Escribe <word>{{word}}</word> para confirmar",
  },
  listFilter: {
    all: "Todos",
    status: "Estado",
    showing: "Se muestran {{shown}} de {{total}}",
    showAll: "Mostrar todo",
    noMatch: "No hay {{noun}} que coincidan.",
  },
  list: {
    search: "Buscar {{things}}",
    filters: "Filtros",
    noMatch: "No hay {{things}} que coincidan con «{{query}}».",
    earlier_one: "{{count}} anterior",
    earlier_many: "{{count}} anteriores",
    earlier_other: "{{count}} anteriores",
    pages: "Páginas",
    range: "{{from}}–{{to}} de {{total}}",
    previousPage: "Página anterior",
    nextPage: "Página siguiente",
    actions: "Acciones",
    actionsFor: "Acciones para {{title}}",
    removeQuestion: "¿{{label}}?",
  },
  recoveryKey: {
    lock: "Guarda primero la clave de recuperación",
    file: "Clave de recuperación de Kumbu²\n\n{{key}}\n\nGuárdala en un lugar seguro, como un gestor de contraseñas, y no en este dispositivo.\nJunto con tu nombre de usuario permite establecer una contraseña nueva y abre tus notas, así que quien tenga ambos tiene tu cuenta.\nSolo se muestra una vez: Kumbu² no puede volver a mostrarla.\n",
    lead: "Esto solo se muestra ahora. Si olvidas tu contraseña, esta clave es la única forma de recuperar tus notas: nadie puede restablecerla por ti, ni siquiera un administrador.",
    label: "Clave de recuperación",
    download: "Descargar",
    copyAgain: "Copiar de nuevo",
    copyFailed: "No se ha podido copiar. Selecciona la clave y cópiala a mano, o descárgala.",
    stored: "He guardado mi clave de recuperación en un lugar seguro, como un gestor de contraseñas.",
    first: "Primero descarga o copia la clave.",
    leaveTitle: "No has guardado tu clave de recuperación",
    leaveText: "Sin ella, una contraseña olvidada significa perder tus notas. No volverás a ver esta clave.",
  },
  leave: {
    stay: "Quedarme",
    leave: "Salir sin ella",
  },
  appError: {
    pageTitle: "Esta página no se ha cargado",
    loadTitle: "Esto no se ha cargado",
    updated: "Puede que Kumbu² se haya actualizado mientras tanto. Recargar suele ayudar.",
    reload: "Recargar",
    openVaults: "Abrir las bóvedas",
    blockFailed: "Este bloque no se ha podido mostrar. El resto de la nota está bien, y el modo escritura muestra el texto del bloque.",
  },
} satisfies Messages<typeof en>;
