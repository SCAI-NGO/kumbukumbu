// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/outside";

export default {
  title: {
    note: "Cette note part chez {{provider}}",
    picture: "Cette image part chez {{provider}}",
    pdf: "Ce PDF part chez {{provider}}",
    dictate: "Ce que vous dites part chez {{provider}}",
  },
  ai: "Le fournisseur reçoit ce sur quoi travaille une action IA : la note, l’image ou les pages du PDF et, si l’action en a besoin, les notes liées que vous choisissez et vos glossaires. Jamais le coffre entier.",
  voice: "Le fournisseur reçoit le texte qui vous est lu à voix haute et, quand vous dictez, ce que vous dites.",
  terms: "Combien de temps {{provider}} le conserve, et dans quel but, dépend de ses conditions, pas de Kumbu².",
  once: "Kumbu² demande une fois par fournisseur.",
  notNow: "Pas maintenant",
  notSent: "Rien n’a été envoyé.",
  ownKey: {
    ai: "Avec votre clé, ce sur quoi travaille une action IA part chez {{provider}}, selon le contrat que vous avez avec ce fournisseur.",
    voice: "Avec votre clé, le texte lu à voix haute et ce que vous dictez partent chez {{provider}}, selon le contrat que vous avez avec ce fournisseur.",
    search: "Avec votre clé, le texte des coffres pour lesquels vous la choisissez et vos recherches dans ces coffres partent chez {{provider}}, selon le contrat que vous avez avec ce fournisseur.",
  },
  agents: "Ce qu’un agent lit part chez l’entreprise derrière son IA, selon les conditions que vous avez avec elle. Ne lui donnez que les coffres dont il a besoin.",
  vault: {
    ready: "Une meilleure recherche par le sens est prête. Pour cela, le texte de chaque section de <em>{{vault}}</em> est envoyé à <em>{{provider}}</em>, dès maintenant puis à chaque modification, ainsi que ce que vous recherchez.",
    keep: "Rester sur ce serveur",
    there: "La recherche par le sens dans <em>{{vault}}</em> s’exécute chez <em>{{provider}}</em>, selon la configuration de ce serveur : le texte de chaque section y est envoyé, dès maintenant puis à chaque modification, ainsi que ce que vous recherchez.",
    allRight: "D’accord",
    back: "Utiliser plutôt ce serveur",
  },
} satisfies Messages<typeof en>;
