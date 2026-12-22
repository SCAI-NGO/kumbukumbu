# Déclaration de confidentialité

Cette déclaration dit ce que ce serveur Kumbu² enregistre à votre sujet, pourquoi et pour combien de temps. Kumbu² est un logiciel libre ; ce serveur est exploité par l’exploitant nommé dans les mentions légales, responsable du traitement de vos données au sens du Règlement général sur la protection des données (RGPD).

<!-- if:contact -->
Pour toute question ou demande concernant vos données, écrivez à {{contact}}.
<!-- end -->
<!-- if:nocontact -->
Pour toute question ou demande concernant vos données, adressez-vous à l’exploitant nommé dans les mentions légales.
<!-- end -->

## Ce qui est enregistré, et pourquoi

**Votre compte.** Votre nom d’utilisateur, votre nom affiché, votre rôle, la date de création du compte et celle de votre dernière connexion. Votre mot de passe lui-même n’est jamais enregistré, seulement ce qu’il faut pour le vérifier. C’est nécessaire pour fournir le service que vous utilisez (art. 6, par. 1, point b du RGPD).

**Vos notes et vos fichiers.** Ils sont enregistrés chiffrés, sous des clés que seuls votre mot de passe, vos sessions et les clés et connexions que vous créez peuvent ouvrir. Leur contenu, leurs noms et leurs chemins sont illisibles dans la base de données, même pour l’exploitant. Qui partage un coffre avec qui, et depuis quand, est enregistré en clair, pour que le partage fonctionne.

**Lecteurs.** Si vous ajoutez un lecteur, ce serveur va chercher ses fichiers sur votre serveur WebDAV, par exemple un Nextcloud, avec l’accès que vous avez enregistré, et n’en conserve qu’un index chiffré. Si vous autorisez aussi les modifications, il conserve une copie chiffrée de ce qu’il y modifie ou supprime, pendant 30 jours ou, si vous le choisissez, jusqu’à 90 ; vous pouvez supprimer ces copies immédiatement. Un journal de ces modifications (quand, quel fichier, par qui) est conservé jusqu’à la suppression de votre compte. Vous seul pouvez lire les copies et le journal, pas l’exploitant.

**Vos sessions.** La connexion dépose un cookie, `__Host-kumbu_session`. Il contient un secret aléatoire et est strictement nécessaire à la connexion. Une session prend fin après 30 minutes sans utilisation et au plus tard après 12 heures ; si vous choisissez de rester connecté, après 7 jours sans utilisation et au plus tard après 30 jours. Pour chaque session, le serveur garde sa dernière utilisation et le type de navigateur et de système (« Firefox on Linux »), déduit de ce qu’envoie votre navigateur, qui n’est pas conservé, afin que vous puissiez voir et terminer vos sessions dans les Réglages.

<!-- if:publish -->
**Notes publiées.** Ouvrir le lien d’une note ou d’un skill publié dépose un cookie, `kumbu_reader` ou `kumbu_skill`, qui ne contient que le code du lien et n’est envoyé qu’à cette page.
<!-- end -->

**Activité.** Pour chaque coffre, le serveur compte combien de fichiers ses membres et leurs agents ont écrits par heure, pendant {{activityDays}} jours. Ces comptes sont chiffrés sous la clé du coffre : seuls ceux qui y ont accès peuvent les lire.

**Adresses IP.** Kumbu² ne tient aucun journal d’accès et n’écrit aucune adresse IP sur disque. Il garde votre adresse en mémoire quelques minutes pour limiter les connexions échouées et tentatives semblables, ce qui protège les comptes contre les essais au hasard (art. 6, par. 1, point f du RGPD).

<!-- if:accessrequests -->
**Demandes d’accès.** Si vous demandez un accès avec le formulaire de la page de connexion, le serveur garde votre nom, votre adresse e-mail et votre message, pour qu’un administrateur décide s’il vous invite (art. 6, par. 1, point b du RGPD). Seuls les administrateurs peuvent les lire. Une demande traitée est supprimée aussitôt, une demande sans réponse après {{accessRequestDays}} jours. Si vous êtes invité, votre nom devient la note de l’invitation, et l’administrateur vous écrit depuis sa propre messagerie.
<!-- end -->

**Sur votre appareil.** L’application garde vos choix (langue, thème, taille du texte, largeur des panneaux, tri d’un tableau ou bloc replié) dans le stockage de votre navigateur, et ses propres fichiers dans le cache du navigateur, pour démarrer vite. Si vous activez le mode hors ligne (Réglages, Cet appareil), une copie chiffrée des coffres que vous choisissez reste dans votre navigateur.
<!-- if:python -->
Les blocs Python s’exécutent uniquement dans votre navigateur : leur code et leurs données ne vont ni au serveur ni ailleurs.
<!-- end -->

<!-- if:novoice -->
**Aucun pistage.** Kumbu² n’utilise que les cookies ci-dessus, strictement nécessaires. Il n’a ni mesure d’audience, ni publicité, ni pistage, et ne charge rien depuis d’autres serveurs, ni polices, ni scripts, ni images : le navigateur ne peut se connecter qu’à ce serveur. C’est pourquoi il ne demande aucun consentement aux cookies.
<!-- end -->
<!-- if:voice -->
**Aucun pistage.** Kumbu² n’utilise que les cookies ci-dessus, strictement nécessaires. Il n’a ni mesure d’audience, ni publicité, ni pistage, et ne charge rien depuis d’autres serveurs, ni polices, ni scripts, ni images : le navigateur ne se connecte qu’à ce serveur et, pendant que vous dictez ou faites lire une note à voix haute, à ElevenLabs (voir plus bas). C’est pourquoi il ne demande aucun consentement aux cookies.
<!-- end -->

## Quand des données quittent ce serveur

Seulement si vous ou l’exploitant le décidez :

- **Vos agents et applications.** Un assistant d’IA ou une autre application que vous connectez avec une clé ou une connexion lit et écrit ce que vous lui permettez. Ce qu’il fait de ces données relève de son fournisseur, que vous avez choisi.
- **Partage.** Un coffre que vous partagez peut être lu par ceux avec qui vous le partagez ; une note que vous publiez, par quiconque a son lien.
<!-- if:curl -->
- **Récupération depuis le web.** Si vous autorisez un agent à récupérer depuis le web, ce serveur demande aux sites que vous avez saisis, avec les clés que vous avez enregistrées, ce que l’agent indique. Les sites voient la requête venir de ce serveur. Un journal des récupérations (qui, quand, quel site, combien) est conservé 90 jours.
<!-- end -->
<!-- if:embeddings -->
- **Recherche sémantique chez un fournisseur externe.** Par défaut, la recherche se fait sur ce serveur. Si le propriétaire d’un coffre, ou l’exploitant, a choisi un fournisseur externe pour un coffre, le texte de ses notes et ses requêtes de recherche vont à ce fournisseur.
<!-- end -->
<!-- if:aiactions -->
- **Actions IA.** Quand vous lancez une action IA, ce sur quoi elle travaille va de ce serveur au fournisseur du modèle qui l’exécute : le texte d’une note ou la partie sélectionnée, les notes liées que vous avez ajoutées, le glossaire du coffre et le vôtre, une image ou les pages d’un PDF. Rien ne part avant que vous n’en lanciez une. Ce que le fournisseur en fait relève de sa propre politique de confidentialité. Le brouillon des notes tirées d’un PDF est stocké chiffré, si bien que vous seul pouvez l’ouvrir, jusqu’à ce que vous l’enregistriez ou le supprimiez, et au plus 30 jours après la dernière étape de la lecture.
<!-- end -->
<!-- if:voice -->
- **Dictée et lecture à voix haute.** Pendant que vous dictez, le son de votre micro va directement de votre navigateur à ElevenLabs (ElevenLabs Inc.), qui le transforme en texte ; pendant que vous faites lire une note, son texte y va et revient sous forme de parole. L’adresse IP de votre navigateur l’accompagne. Rien ne part tant que vous ne faites ni l’un ni l’autre, et rien ne passe par ce serveur.
<!-- end -->
<!-- if:voiceus -->
  ElevenLabs le traite hors de l’UE, principalement aux États-Unis.
<!-- end -->
<!-- if:voiceeu -->
  ElevenLabs le traite dans l’UE.
<!-- end -->
<!-- if:voicein -->
  ElevenLabs le traite en Inde.
<!-- end -->
<!-- if:voicesg -->
  ElevenLabs le traite à Singapour.
<!-- end -->
<!-- if:voicezero -->
  L’exploitant demande à ElevenLabs de n’en rien conserver (mode de conservation zéro).
<!-- end -->
<!-- if:voicelogged -->
  ElevenLabs le conserve selon sa propre politique de confidentialité.
<!-- end -->
<!-- if:marketplaces -->
- **Places de marché de skills.** Quand vous les parcourez, le serveur récupère des listes de skills sur GitHub. Rien vous concernant n’est envoyé.
<!-- end -->

## Combien de temps

Vos données sont conservées tant que votre compte existe. Supprimer votre compte supprime avec lui vos coffres, clés, connexions et sessions ; si vous le souhaitez, les membres d’un coffre que vous partagez le gardent encore 7 jours, en lecture seule. Une note supprimée reste 30 jours dans la corbeille, chaque note garde ses 10 dernières versions, et les points de sauvegarde restent jusqu’à ce que vous les retiriez. Les sauvegardes de l’exploitant peuvent contenir des données aussi longtemps qu’elles sont conservées.

## Vos droits

Vous avez un droit d’accès, de rectification, d’effacement, de limitation du traitement, de portabilité et d’opposition (art. 15 à 21 du RGPD). Vous pouvez en exercer une grande partie vous-même : exporter vos coffres (Réglages, Compte, Données), modifier ou supprimer des notes, et supprimer votre compte. Pour tout le reste, adressez-vous à l’exploitant. Vous avez aussi le droit d’introduire une réclamation auprès d’une autorité de contrôle de la protection des données, notamment dans l’État membre de l’UE où vous vivez ou travaillez.
