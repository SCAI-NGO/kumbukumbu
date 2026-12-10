// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/twoFactor";

export default {
  code: {
    label: "Code de votre application d'authentification",
    signInLabel: "Code de votre application d'authentification ou code de récupération",
    hint: "Six chiffres, de Bitwarden, Aegis, 2FAS ou une application similaire.",
  },
  stepUp: {
    usePassword: "Utiliser le mot de passe à la place",
    useCode: "Utiliser un code à la place",
  },
  signIn: {
    lead: "Votre compte utilise la connexion à deux facteurs. Saisissez le code que votre application d'authentification affiche maintenant.",
    submit: "Se connecter",
    back: "Retour",
    removed: "Un admin a supprimé votre connexion à deux facteurs le {{date}}. Configurez-la à nouveau dans Réglages › Compte.",
  },
  forgot: {
    lead: "Votre compte utilise la connexion à deux facteurs : saisissez un code de votre application d'authentification ou un code de récupération.",
  },
  row: {
    title: "Connexion à deux facteurs",
    off: "Désactivée. Activée, la connexion demande aussi un code d'une application d'authentification.",
    on: "Activée depuis le {{date}}. Codes de récupération restants : {{left}}.",
    setUp: "Configurer…",
    newCodes: "Nouveaux codes de récupération…",
    turnOff: "Désactiver…",
  },
  setup: {
    title: "Configurer la connexion à deux facteurs",
    scan: "Scannez ce code avec votre application d'authentification (Bitwarden, Aegis, 2FAS, Google Authenticator, 1Password).",
    qr: "QR code à scanner avec votre application d'authentification",
    manual: "Ou saisissez cette clé dans l'application",
    copyKey: "Copier la clé",
    confirm: "Saisissez le code que l'application affiche maintenant, pour vérifier que tout fonctionne.",
    turnOn: "Activer",
    busy: "Préparation…",
  },
  codes: {
    title: "Vos codes de récupération",
    lead: "Chaque code vous connecte une fois à la place de votre application d'authentification, si vous perdez votre téléphone. Gardez-les dans votre gestionnaire de mots de passe ou imprimez-les. Ils ne sont affichés que maintenant.",
    label: "Codes de récupération",
    download: "Télécharger",
    file: "Codes de récupération Kumbu² pour la connexion à deux facteurs. Chacun fonctionne une fois.\n\n{{codes}}\n",
    stored: "J'ai conservé ces codes",
    first: "Téléchargez-les ou copiez-les d'abord.",
    lock: "Enregistrez d'abord les codes de récupération",
    leaveTitle: "Vous n'avez pas enregistré vos codes de récupération",
    leaveText: "Sans eux, un téléphone perdu vous bloque jusqu'à ce qu'un admin vous aide. Vous ne reverrez pas ces codes.",
  },
  newCodes: {
    title: "Nouveaux codes de récupération",
    text: "Vos anciens codes de récupération cessent de fonctionner, et dix nouveaux sont affichés une seule fois.",
    make: "Créer de nouveaux codes",
  },
  turnOff: {
    title: "Désactiver la connexion à deux facteurs ?",
    text: "La connexion ne demandera plus que votre mot de passe. Vos codes de récupération cessent de fonctionner.",
    action: "Désactiver",
  },
  required: {
    title: "Configurer la connexion à deux facteurs",
    lead: "Ce serveur demande à chacun de se connecter aussi avec un code d'une application d'authentification. Configurez-la pour continuer.",
    start: "Configurer maintenant",
    signOut: "Se déconnecter",
    signOutFailed: "La déconnexion n'a pas fonctionné. Réessayez.",
  },
  admin: {
    column: "Deux facteurs",
    on: "Deux facteurs activés",
    remove: "Supprimer la connexion à deux facteurs…",
    removePrimary: "Seul l'administrateur principal peut désactiver sa propre connexion à deux facteurs, dans les Réglages.",
    removeTitle: "Supprimer la connexion à deux facteurs de {{name}} ?",
    removeText: "Pour un téléphone perdu sans code de récupération restant. {{name}} se connecte alors avec le mot de passe seul, et en est informé à la prochaine connexion.",
    removeAction: "Supprimer",
  },
} satisfies Messages<typeof en>;
