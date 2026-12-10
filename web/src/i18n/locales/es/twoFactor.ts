// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Código de tu app de autenticación",
    signInLabel: "Código de tu app de autenticación o un código de recuperación",
    hint: "Seis dígitos, de Bitwarden, Aegis, 2FAS o una app similar.",
  },
  stepUp: {
    usePassword: "Usar la contraseña en su lugar",
    useCode: "Usar un código en su lugar",
  },
  signIn: {
    lead: "Tu cuenta tiene inicio de sesión en dos pasos. Introduce el código que muestra ahora tu app de autenticación.",
    submit: "Iniciar sesión",
    back: "Atrás",
    removed: "Un admin quitó tu inicio de sesión en dos pasos el {{date}}. Vuelve a configurarlo en Ajustes › Cuenta.",
  },
  forgot: {
    lead: "Tu cuenta tiene inicio de sesión en dos pasos: introduce un código de tu app de autenticación o un código de recuperación.",
  },
  row: {
    title: "Inicio de sesión en dos pasos",
    off: "Desactivado. Activado, al iniciar sesión también se pide un código de una app de autenticación.",
    on: "Activado desde el {{date}}. Códigos de recuperación restantes: {{left}}.",
    setUp: "Configurar…",
    newCodes: "Nuevos códigos de recuperación…",
    turnOff: "Desactivar…",
  },
  setup: {
    title: "Configurar el inicio de sesión en dos pasos",
    scan: "Escanea este código con tu app de autenticación (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "Código QR para escanear con tu app de autenticación",
    manual: "O escribe esta clave en la app",
    copyKey: "Copiar la clave",
    confirm: "Introduce el código que muestra ahora la app, para comprobar que funciona.",
    turnOn: "Activar",
    busy: "Preparando…",
  },
  codes: {
    title: "Tus códigos de recuperación",
    lead: "Cada código te permite iniciar sesión una vez en lugar de tu app de autenticación, por si pierdes el móvil. Guárdalos en tu gestor de contraseñas o imprímelos. Solo se muestran ahora.",
    label: "Códigos de recuperación",
    download: "Descargar",
    file: "Códigos de recuperación de Kumbu² para el inicio de sesión en dos pasos. Cada uno funciona una vez.\n\n{{codes}}\n",
    stored: "He guardado estos códigos",
    first: "Descárgalos o cópialos primero.",
    lock: "Guarda primero los códigos de recuperación",
    leaveTitle: "No has guardado tus códigos de recuperación",
    leaveText: "Sin ellos, un móvil perdido te deja fuera hasta que un admin te ayude. No volverás a ver estos códigos.",
  },
  newCodes: {
    title: "Nuevos códigos de recuperación",
    text: "Tus códigos de recuperación antiguos dejan de funcionar, y se muestran diez nuevos una sola vez.",
    make: "Crear códigos nuevos",
  },
  turnOff: {
    title: "¿Desactivar el inicio de sesión en dos pasos?",
    text: "Al iniciar sesión solo se pedirá tu contraseña. Tus códigos de recuperación dejan de funcionar.",
    action: "Desactivar",
  },
  required: {
    title: "Configurar el inicio de sesión en dos pasos",
    lead: "Este servidor pide a todos que inicien sesión también con un código de una app de autenticación. Configúralo para continuar.",
    start: "Configurar ahora",
    signOut: "Cerrar sesión",
    signOutFailed: "No se pudo cerrar la sesión. Inténtalo de nuevo.",
  },
  admin: {
    column: "Dos pasos",
    on: "Dos pasos activado",
    remove: "Quitar el inicio de sesión en dos pasos…",
    removePrimary: "Solo el administrador principal puede desactivar su propio inicio de sesión en dos pasos, en Ajustes.",
    removeTitle: "¿Quitar el inicio de sesión en dos pasos de {{name}}?",
    removeText: "Para un móvil perdido sin códigos de recuperación restantes. {{name}} inicia sesión entonces solo con la contraseña, y se le avisa en el siguiente inicio de sesión.",
    removeAction: "Quitar",
  },
} satisfies Messages<typeof en>;
