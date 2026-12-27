// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Esta nota va a {{provider}}",
    picture: "Esta imagen va a {{provider}}",
    pdf: "Este PDF va a {{provider}}",
    dictate: "Lo que dices va a {{provider}}",
  },
  ai: "El proveedor recibe aquello con lo que trabaja una acción de IA: la nota, la imagen o las páginas del PDF y, cuando la acción los necesita, las notas enlazadas que elijas y tus glosarios. Nunca la bóveda entera.",
  voice: "El proveedor recibe el texto que se te lee en voz alta y, cuando dictas, lo que dices.",
  terms: "Cuánto tiempo lo guarda {{provider}}, y para qué, lo deciden sus condiciones, no Kumbu².",
  once: "Kumbu² pregunta una vez por proveedor.",
  notNow: "Ahora no",
  notSent: "No se ha enviado nada.",
  ownKey: {
    ai: "Con tu clave, aquello con lo que trabaja una acción de IA va a {{provider}}, según el contrato que tienes con ese proveedor.",
    voice: "Con tu clave, el texto leído en voz alta y lo que dictas van a {{provider}}, según el contrato que tienes con ese proveedor.",
    search: "Con tu clave, el texto de las bóvedas para las que la elijas y tus búsquedas en ellas van a {{provider}}, según el contrato que tienes con ese proveedor.",
  },
  agents: "Lo que lee un agente va a la empresa que está detrás de su IA, según las condiciones que tienes con ella. Dale solo las bóvedas que necesita.",
  vault: {
    ready: "Hay lista una mejor búsqueda por significado. Para ella, el texto de cada sección de <em>{{vault}}</em> se envía a <em>{{provider}}</em>, ahora y con cada cambio, y también lo que buscas.",
    keep: "Mantener en este servidor",
    there: "La búsqueda por significado en <em>{{vault}}</em> se ejecuta en <em>{{provider}}</em>, tal como está configurado este servidor: el texto de cada sección se envía allí, ahora y con cada cambio, y también lo que buscas.",
    allRight: "De acuerdo",
    back: "Usar mejor este servidor",
  },
} satisfies Messages<typeof en>;
