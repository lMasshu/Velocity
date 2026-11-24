# Pistes à valider — aucune gravité attribuée

Ces pistes ont subi deux revues indépendantes des sources après la chasse. Aucune n'est une vulnérabilité confirmée. Les étapes locales exigent un sandbox OS conforme et des données/principaux factices ; aucune étape n'autorise de sonde sur un service déployé.

## Dénivelé client non contrôlé avant calcul de progression serveur

Identifiant : `activity/unchecked-elevation-to-xp`

La lecture indépendante conserve l'hypothèse : un joueur muni de son propre bearer peut soumettre une activité sans distance ni durée avec 100000 mètres de dénivelé et atteindre le calcul de 200000 XP. Ce résultat est prédit par les sources, non observé. La ressource concernée est le compteur de progression tenu par le serveur pour ce joueur, également projeté publiquement ; ce n'est ni une modification d'un autre compte, ni une élévation de rôle. La frontière pertinente est l'intégrité de la récompense serveur soumise à l'anti-triche, pas la propriété du compte. Aucun dégât de raid ni avantage privilégié n'est établi.

**Hypothèse étayée par les sources**

Le schéma HTTP accepte elevationGainMeters comme nombre sans borne de plausibilité. validateRecording autorise l'absence de journal et, lorsqu'il existe, valide sa cohérence sans attester l'effort physique ni comparer le dénivelé récompensé aux altitudes. L'anti-triche annonce une plausibilité humaine mais ne contrôle que l'ordre des dates et la vitesse moyenne distance/durée. ActivityService transforme ensuite ce champ en XP sans autre validation. Le stockage PostgreSQL arrondit le dénivelé, impose un INTEGER non négatif et crédite l'expérience atomiquement ; ces protections ne rejettent pas la valeur bornée proposée pour un joueur neuf.

### Trace

1. `apps/api/src/infrastructure/http/app.ts:431` — **POST /api/activities** : Entrée JSON sous jwtVerify ; schéma analysé avant appel au service. playerId est imposé par req.user.sub, tandis que elevationGainMeters provient du corps.
2. `apps/api/src/core/services/recordingValidation.ts:15` — **validateRecording** : L'absence de journal réussit immédiatement. Avec journal, transitions, temps, échantillons, segments et projection sont contrôlés, mais pas le dénivelé de l'enveloppe.
3. `apps/api/src/core/services/antiCheatService.ts:32` — **validateActivity** : Dates égales et distance/durée nulles ne sont pas rejetées ; aucune condition ne porte sur elevationGainMeters.
4. `apps/api/src/core/services/activityService.ts:92` — **recordActivity** : Calcule floor(distanceMeters / 10) + floor(elevationGainMeters * 2), vérifie l'existence du joueur et persiste l'activité avant addExperience. Les doublons externes sont refusés avant crédit.
5. `apps/api/src/infrastructure/repositories/postgres/pgPlayerRepo.ts:98` — **addExperience** : UPDATE paramétré et atomique de l'expérience et du niveau du seul joueur identifié, avec troncature du delta mais sans plausibilité supplémentaire.

### Éléments vérifiés

- `apps/api/src/infrastructure/http/app.ts:83` — Le dénivelé est un nombre optionnel par défaut nul, sans plafond ni relation aux autres métriques.
- `apps/api/src/infrastructure/http/app.ts:447` — L'identité signée remplace toute identité client : la mutation n'est pas inter-principal.
- `apps/api/src/core/services/antiCheatService.ts:16` — Le contrôle revendique un effort humain plausible ; le compteur XP n'est donc pas simplement un champ de profil librement éditable.
- `apps/api/src/core/services/activityService.ts:93` — Le dénivelé déclaré alimente directement elevationXp ; 100000 correspond à 200000 XP par calcul source, non par observation.
- `apps/api/src/infrastructure/repositories/postgres/pgActivityRepo.ts:99` — Le dénivelé est arrondi avant insertion ; les coordonnées vides deviennent un tracé NULL via toLineStringGeoJson, sans rejet de cette forme.
- `database/init.sql:50` — 100000 est représentable et respecte la contrainte de dénivelé non négatif. Pour un joueur neuf, 200000 respecte aussi experience INTEGER non négatif ligne 16 ; aucune valeur arbitrairement grande n'est garantie acceptable.
- `apps/api/src/infrastructure/repositories/inMemory/inMemoryPlayerRepo.ts:52` — Le dépôt mémoire applique également le delta sans contrôle de plausibilité ; ce chemin comparable ne réfute pas l'hypothèse.
- `apps/api/src/core/entities/player.ts:74` — La projection publique expose expérience et niveau, sans en faire des rôles d'autorisation.
- `apps/api/src/core/services/activityService.test.ts:97` — Le test source attend une récompense de distance et de dénivelé, mais ne couvre pas un dénivelé incompatible avec une activité nulle ; aucun test n'a été exécuté.
- `apps/api/src/infrastructure/events/inMemoryEventPublisher.ts:6` — Le publisher par défaut se limite à un tableau mémoire ; index.ts ne fournit pas de publisher externe. La publication ne démontre pas de consommation ni de dégâts de raid.

### Blocages exacts

- Exécution cible interdite par le mandat SOURCE ONLY. Aucune sandbox OS approuvée réunissant réseau externe interdit, environnement vide allowlisté, sources et outils en lecture seule, écritures scratch seules et limites CPU/mémoire/processus/disque/temps n'est disponible ; le statut HTTP et le crédit persistant n'ont pas été observés.
- La promotion d'artefacts d'exécution n'est pas autorisée : allowlist vide et limites de zéro octet. Une observation future doit être explicitement autorisée et promue par le parent avant de servir de preuve.

### Validation sûre

**Fixture locale isolée :** Après autorisation et mise en place de toutes les protections de sandbox, utiliser uniquement des dépôts isolés et deux joueurs fictifs A et B neufs. Authentifier A via l'interface normale, relever les expériences de A et B, puis injecter une seule requête POST /api/activities avec son bearer et le corps {"activityType":"run","startedAt":"2026-11-01T10:00:00Z","endedAt":"2026-11-01T10:00:00Z","durationSeconds":0,"distanceMeters":0,"elevationGainMeters":100000,"coordinates":[]}. Observer statut, xpEarned et lecture ultérieure de A ; vérifier que B reste inchangé. Le résultat attendu par source est 201 et +200000 XP pour A seulement. Arrêter après cette observation. Répéter séparément sur un PostgreSQL jetable uniquement si la persistance PostgreSQL doit être revendiquée. Aucun broker, raid, service partagé ni réseau externe. Déclarer à l'avance un petit artefact de résultat et son budget pour promotion parent.

**Observation par le propriétaire :** Aucune sonde déployée n'est nécessaire ni autorisée. Le propriétaire peut confirmer hors ligne si la progression publique doit être réservée aux efforts plausibles plutôt qu'aux métriques librement déclarées ; aucune conséquence économique, administrative ou inter-principal ne doit être ajoutée sans preuve distincte.


## Inférence adaptative possible des départs GPS via les suggestions

Identifiant : `api/social/suggestions-private-start-spatial-oracle`

La découverte de joueurs à l'échelle urbaine et le compte de leurs sorties dans la zone sont intentionnels ; ni les profils publics ni le suivi unilatéral ne constituent ici une violation. En revanche, les sources permettent de déplacer le centre exact au moyen d'une nouvelle activité du demandeur et exposent un compte par identité calculé sur les départs réservés au propriétaire. Le gain de précision par observations successives reste à démontrer sur une cible factice isolée. Aucun tracé, domicile ou emplacement actuel n'a été obtenu ; aucune exécution ni requête réseau n'a été effectuée.

**Hypothèse étayée par les sources**

Le rayon de 10 km ne quantifie pas le centre : homeZones conserve le départ exact de la sortie la plus récente de chaque groupe. Les comptes spatiaux par identité sont renvoyés sans quantification supplémentaire. La restriction aux 200 départs récents du demandeur, les exclusions, le classement et les dix résultats bornent la visibilité mais ne réfutent pas le scénario d'une cible seule. Les coordonnées soumises ne sont pas une preuve de présence physique.

### Trace

1. `apps/api/src/infrastructure/http/app.ts:431` — **POST /api/activities** : Entrée authentifiée : schéma Zod, corps limité à 32 Mio, coordonnées fournies par le client, recording facultatif et playerId imposé depuis le JWT vérifié.
2. `apps/api/src/core/services/recordingValidation.ts:16` — **validateRecording** : Sans recording, validation acceptée ; AntiCheatService impose cohérence temporelle et plafond de vitesse moyenne, sans authentifier la position.
3. `apps/api/src/core/services/activityService.ts:98` — **recordActivity** : Après validation et vérification du joueur, les coordonnées du demandeur sont persistées ; PostgreSQL exige au moins deux points pour produire un tracé.
4. `apps/api/src/core/services/socialService.ts:112` — **suggestions** : homeZones traite les 200 départs récents du demandeur ; recherches main et éventuellement last à 10 km, exclusion de soi et des suivis, dix candidats par recherche puis classement final.
5. `apps/api/src/infrastructure/repositories/postgres/pgSocialRepo.ts:172` — **playersActiveNear** : Requête paramétrée : préfiltre géométrique, ST_DWithin sur le départ, exclusions puis COUNT par joueur, tri compte décroissant/pseudo et limite. La variante mémoire utilise haversine, avec une métrique distincte du geography PostgreSQL.
6. `apps/api/src/infrastructure/http/app.ts:397` — **GET /api/friends/suggestions** : Réponse au joueur authentifié : projection publique, activityCount et reason ; aucune coordonnée directement renvoyée.

### Éléments vérifiés

- `apps/api/src/core/ports/socialRepository.ts:25` — Politique explicite : le tracé GPS est réservé au propriétaire ; les statistiques sociales ne sont pas pour autant toutes privées.
- `apps/api/src/infrastructure/http/app.ts:505` — La lecture directe vérifie le propriétaire et renvoie le même 404 pour absence et autre propriétaire.
- `apps/api/src/core/services/homeZone.ts:62` — Le centre garde les coordonnées exactes du premier départ du groupe parcouru du plus récent au plus ancien. Un nouveau départ proche déplace donc ce centre ; la zone n'est pas une cellule urbaine stable.
- `apps/api/src/core/services/homeZone.ts:100` — rankSuggestions déduplique en faveur de main, réserve jusqu'à trois places last et complète les places libres ; aucune modification du compte. Un résultat absent ne prouve pas à lui seul une distance supérieure au rayon.
- `apps/api/src/infrastructure/repositories/postgres/pgSocialRepo.ts:179` — Le compte dépend du départ précis de chaque activité cible et le tri/limite peuvent masquer cette cible dans une zone peuplée.
- `apps/api/src/infrastructure/repositories/inMemory/inMemorySocialRepo.ts:125` — Même sélection conceptuelle sur le premier point des activités ayant au moins deux coordonnées, puis compte, tri et limite.
- `apps/api/src/core/services/socialService.test.ts:207` — Tests lus seulement : proximité et comptes par joueur explicitement attendus ; les cas suivants documentent dernière ville, exclusion des suivis et limite dix. Ils ne démontrent pas une inférence fine.

### Blocages exacts

- Exécution cible interdite : aucun sandbox approuvé garantissant réseau externe coupé, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et budgets CPU/mémoire/processus/fichiers/disque/temps bornés. Allowlist de promotion vide.
- La distinction spatiale sous l'échelle urbaine n'a pas été observée de bout en bout sur données factices. Il faut vérifier le déplacement effectif du centre, les effets main/last, le classement et les différences de métrique des deux dépôts, sans assimiler la seule suggestion urbaine à une fuite.

### Validation sûre

**Fixture locale isolée :** Uniquement après fourniture du sandbox complet : utiliser deux comptes factices, demandeur neuf et cible non suivie avec une seule activité à deux points autour d'un départ connu. Vérifier le 404 du détail pour le demandeur. Préfixer un maximum de quatre centres valides proches entre eux, de part et d'autre de la frontière des 10 km et choisis pour distinguer deux départs hypothétiques séparés de 100 m. Soumettre successivement une activité à deux points par centre, sans recording ni external, avec startedAt strictement croissant et métriques temporelles cohérentes. Après chaque insertion, appeler suggestions et relever uniquement identité factice, compte et reason. Vérifier dans la fixture que main prend le dernier centre et last reste nul ; avec une seule cible, aucun masquage par classement n'est attendu. Répéter séparément en mémoire et sur PostgreSQL/PostGIS entièrement isolé, avec centres adaptés à chaque métrique. Arrêter à la distinction minimale ; ne déduire ni domicile ni position actuelle.

**Observation par le propriétaire :** Aucun sondage déployé. Le propriétaire peut préciser hors ligne la garantie de confidentialité attendue : découverte urbaine autorisée versus inférence fine de départs historiques. Une validation éventuelle doit se faire sur une instance jetable locale avec données factices, jamais sur les activités d'utilisateurs réels.


## Pré-enregistrement local puis liaison fédérée conservant le mot de passe initial

Identifiant : `authService/register-unverified-email/google-auto-link-retains-password`

La source permet à A de pré-enregistrer une adresse encore libre sans en prouver la possession. Si B, propriétaire de cette adresse, présente ensuite une identité fédérée valide avec email_verified=true et un sub non encore lié, le service rattache cette identité au même player.id et conserve le mot de passe choisi par A. La connexion locale continue de vérifier ce facteur, sans exclure les comptes liés. Une reconnexion de A pourrait donc donner accès aux activités privées ultérieurement ajoutées par B à ce compte commun. Cela exige le pré-enregistrement, la disponibilité du flux fédéré et l'interaction ultérieure de B ; ni prise de contrôle de comptes déjà établis, ni contournement cryptographique, ni politique Auth0 déployée ne sont démontrés.

**Hypothèse étayée par les sources**

L'égalité des adresses normalisées déclenche une liaison automatique alors que la création locale n'établit pas la possession de l'adresse. Le contrôle emailVerified porte sur la nouvelle identité fédérée, pas sur la légitimité du mot de passe local conservé.

### Trace

1. `apps/api/src/infrastructure/http/app.ts:273` — **POST /api/auth/register** : Route sans authenticate : validation syntaxique Zod, mot de passe conforme et limitation de débit, puis création et délivrance immédiate d'une session à la ligne 280, sans preuve de possession de l'adresse.
2. `apps/api/src/core/services/authService.ts:96` — **AuthService.register** : Après normalisation et rejet des adresses ou pseudos existants, crée un compte avec le hash du mot de passe fourni et auth0Sub=null.
3. `apps/api/src/infrastructure/http/app.ts:318` — **POST /api/auth/google** : Exige un vérificateur configuré et un idToken de forme acceptée ; vérifie ce jeton avant loginWithGoogle et sessionFor à la ligne 323, sans session locale préalable.
4. `apps/api/src/infrastructure/auth/auth0IdentityVerifier.ts:33` — **Auth0IdentityVerifier.verify** : jwtVerify contrôle le jeton avec issuer, audience et RS256 ; sub et email doivent être des chaînes, et emailVerified vaut strictement payload.email_verified===true. Cela ne vérifie pas le créateur du facteur local.
5. `apps/api/src/core/services/authService.ts:128` — **AuthService.loginWithGoogle** : Si le sub n'est pas déjà lié, exige emailVerified, normalise l'adresse, puis lie automatiquement le compte de même adresse aux lignes 131-132.
6. `apps/api/src/infrastructure/repositories/postgres/pgPlayerRepo.ts:92` — **PgPlayerRepository.linkAuth0Sub** : UPDATE modifie seulement auth0_sub et retourne le compte ; id et password_hash sont conservés.
7. `apps/api/src/core/services/authService.ts:112` — **AuthService.login** : Retrouve le compte par adresse et accepte le mot de passe si son hash est valide, indépendamment de auth0Sub.
8. `apps/api/src/infrastructure/http/app.ts:296` — **POST /api/auth/login** : Retourne sessionFor(player), qui signe sub=player.id à la ligne 248 : le facteur local conservé et l'identité fédérée obtiennent ainsi l'autorité du même compte.

### Éléments vérifiés

- `apps/api/src/core/services/authService.test.ts:87` — Test source non exécuté : refuse la liaison d'une identité non vérifiée, puis exige le même id et un passwordHash scrypt après liaison. Il ne teste pas la reconnexion locale après liaison.
- `apps/api/src/infrastructure/repositories/inMemory/inMemoryPlayerRepo.ts:48` — Le dépôt mémoire lie par copie {...p, auth0Sub}, conservant également id et passwordHash.
- `database/init.sql:10` — CITEXT unique empêche les doublons d'adresse ; auth0_sub est également unique et le compte doit avoir au moins un facteur. Aucun état de vérification locale dans cette table ne distingue le pré-enregistrement.
- `apps/api/src/infrastructure/http/app.ts:506` — Le tracé individuel est protégé par JWT puis égalité activity.playerId===req.user.sub. La création utilise req.user.sub à la ligne 447 : le partage du même sub exposerait donc les futures activités de B à une session locale de A.
- `apps/api/src/core/services/passwordHasher.ts:47` — Le mot de passe est dérivé avec scrypt et comparé en temps constant ; ce contrôle authentifie le facteur initial, sans établir la possession de l'adresse.
- `apps/api/src/index.ts:50` — Le flux fédéré est désactivé sans AUTH0_DOMAIN ou AUTH0_CLIENT_ID. Leur configuration effective et la politique du tenant ne sont pas observées.

### Blocages exacts

- Aucune exécution cible autorisée : absence de sandbox approuvé avec réseau isolé, environnement allowlisté, cible et outils en lecture seule, écritures scratch uniquement et limites explicites de ressources et de durée. La reconnexion après liaison et la lecture d'une activité fictive ne sont donc pas observées.
- La disponibilité déployée du flux fédéré et l'émission pour B d'un jeton accepté portant cette adresse et email_verified=true ne sont pas établies ; aucune politique Auth0 inconnue n'est supposée.

### Validation sûre

**Fixture locale isolée :** Après fourniture du sandbox approuvé, utiliser buildApp avec dépôt mémoire neuf, vérificateur de test injecté et acteurs fictifs A/B, sans réseau externe. Inscrire victim@example.test avec le pseudo PreActor et le mot de passe conforme FixtureOnly!2026 choisi par A. Faire retourner au vérificateur pour B un sub inédit et la même adresse vérifiée ; appeler la route Google et comparer les player.id. Vérifier la conservation exacte du hash, puis obtenir une nouvelle session locale avec le mot de passe de A. Créer avec la session B une seule activité fictive conforme, puis vérifier que la nouvelle session A peut lire cette activité et qu'un troisième compte distinct reçoit 404. Inclure les contrôles négatifs emailVerified=false, mauvais mot de passe et vérificateur absent. Arrêter au premier résultat minimal, sans identité réelle ni données existantes.

**Observation par le propriétaire :** Le propriétaire peut examiner hors ligne sa configuration et les règles du tenant pour établir si la connexion Google est active et si un propriétaire légitime peut obtenir un ID token destiné au client configuré avec l'adresse concernée et email_verified=true, sans rattachement préalable au sub. Ne transmettre aucun secret ni jeton ; ne pas sonder le déploiement ou utiliser de compte réel pour ce contrôle.


## Publication PostgreSQL de développement : accès non autorisé à valider

Identifiant : `infrastructure/docker-compose.yml:published-development-postgres`

Le démarrage local documenté sélectionne explicitement ce manifeste, qui publie le port PostgreSQL sans adresse loopback explicite et configure un identifiant de développement fixe. Le principal envisagé est un client réseau non autorisé, distinct de l'opérateur local, utilisant le protocole PostgreSQL pour lire ou modifier la base. Ni son chemin réseau effectif, ni l'acceptation de cet identifiant, ni la présence de données applicatives dans ce volume ne sont établis. Aucune exposition publique ou compromission n'est démontrée. README.md:94 est une sélection opérateur, pas une entrée attaquant ; la frontière pertinente est la publication PostgreSQL.

**Hypothèse étayée par les sources**

Association, dans le manifeste de développement documenté, d'un identifiant fixe et d'une publication de port sans restriction loopback explicite. Cette configuration pourrait franchir la frontière entre réseau non autorisé et stockage si les contrôles effectifs du déploiement et du volume le permettent.

### Trace

1. `infrastructure/docker-compose.yml:10` — **postgres.ports — entrée réseau PostgreSQL déclarée** : Le client moins fiable envisagé sélectionnerait le port hôte 5432 et présenterait une authentification PostgreSQL ; la déclaration ne démontre pas qu'il peut atteindre ce port.
2. `infrastructure/docker-compose.yml:8` — **postgres.environment** : Un identifiant de développement fixe est fourni à l'image pour l'initialisation ; sa valeur n'est pas reproduite et sa validité sur un volume existant reste inconnue.
3. `infrastructure/docker-compose.yml:12` — **postgres.volumes** : La ressource potentiellement affectée est la base persistée dans postgres_data. Un accès non autorisé à son contenu est hypothétique, non observé.

### Éléments vérifiés

- `README.md:94` — La commande de démarrage local sélectionne explicitement infrastructure/docker-compose.yml, sans second fichier dans cette commande.
- `README.md:96` — Les services sont décrits comme accessibles sur localhost ; cette indication ne configure pas une restriction réseau.
- `infrastructure/docker-compose.yml:10` — Publication 5432:5432 sans adresse hôte explicite ; aucune preuve des interfaces effectives, des ACL ou du routage.
- `infrastructure/docker-compose.yml:8` — Mot de passe de développement fixé dans la source, sans lecture de fichier .env.
- `infrastructure/docker-compose.yml:12` — Volume PostgreSQL persistant ; les variables d'initialisation ne prouvent pas l'authentification actuelle d'une base déjà initialisée.
- `infrastructure/docker-compose.yml:13` — Scripts init et seed montés en lecture seule ; aucun remplacement de pg_hba.conf ni politique réseau explicite n'est déclaré dans ce manifeste.
- `docs/architecture.md:59` — L'architecture prévoit une écoute privée et interdit l'accès extérieur ; VLAN, VPN et filtrage réels ne sont pas attestés par ce schéma.
- `apps/api/src/index.ts:31` — L'API choisit PostgreSQL seulement avec DATABASE_URL, sinon utilise la mémoire ; la présence de données applicatives dans ce volume n'est donc pas garantie. Les contrôles JWT de l'API ne protègent pas une connexion PostgreSQL directe.

### Blocages exacts

- La sélection du manifeste est établie pour le démarrage local documenté, pas pour une instance active : configuration effective, éventuels overrides, version et paramètres Docker/Compose non observés.
- Interfaces réellement publiées, topologie hôte/VM, routage et filtrage jusqu'au port PostgreSQL non observés ; aucun accès depuis Internet ou depuis un réseau non autorisé ne peut être supposé.
- État du volume, règles PostgreSQL effectives, rotation de l'identifiant et contenu applicatif non observés ; les variables d'initialisation ne démontrent pas un accès à une base existante.
- Aucun sandbox approuvé : isolation réseau, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch uniquement et limites de ressources ne sont pas disponibles ensemble ; aucune exécution cible ni reproduction locale n'a été faite.

### Validation sûre

**Fixture locale isolée :** Dans un futur sandbox OS approuvé sans réseau externe, environnement vide allowlisté, outils/cible en lecture seule et limites explicites, rendre une copie du manifeste avec identifiants factices sans lire de .env. Vérifier la publication déclarée et les paramètres pertinents de la version locale. Si nécessaire, utiliser uniquement un volume jetable, une base factice et un enregistrement factice pour vérifier une authentification et une lecture minimales via une interface isolée. Ne pas toucher aux volumes existants ; cette expérience ne prouverait pas l'exposition déployée.

**Observation par le propriétaire :** Le propriétaire examine hors ligne le manifeste effectivement consommé et ses overrides, la version/configuration Docker, les interfaces de publication, les ACL et le routage entre un principal réseau précisément désigné comme non autorisé et PostgreSQL. Il vérifie localement les règles d'authentification et l'état d'initialisation/rotation du volume sans communiquer d'identifiant ni donnée. Fournir uniquement un constat expurgé indiquant si ce principal dispose du chemin réseau et si l'identifiant de développement reste accepté. Aucun probe distant, accès à une donnée réelle ou changement du volume n'est requis.


## Le repli coach peut réattribuer un message de A à la session B

Identifiant : `mobile-ionic/ApiClient/streamCoachMessage/cross-principal-fallback`

La source permet l'intercalation suivante sur une même instance cliente partagée : A soumet un texte, se déconnecte, B se connecte, puis la tentative stream initiale échoue avant que authorizedFetch retourne une réponse réussie. Le catch réémet le texte capturé avec le bearer courant B. Sous réserve d'acceptation de cette seconde requête, le serveur enregistre le texte sous B et son historique privé le restitue à B. Cela constitue une divulgation potentielle de A à B et une écriture non demandée sous B, pas un contournement du JWT ni un accès à un compte distant arbitraire. L'intercalation et son résultat n'ont pas été exécutés.

**Hypothèse étayée par les sources**

streamCoachMessage conserve le message mais pas la génération de session ; son catch appelle sendCoachMessage, dont authorizedFetch reconstruit Authorization depuis authToken mutable. endSession/startSession modifient ce champ sans annulation des opérations en cours. Une génération capturée au début, vérifiée avant toute reprise, et une annulation au logout empêcheraient cette réattribution ; conserver puis réutiliser l'ancien bearer après logout ne serait pas un correctif approprié.

### Trace

1. `mobile-ionic/src/components/GuildMasterModal.tsx:141` — **handleSendMessage** : Le texte saisi et normalisé de A est transmis au singleton apiClient.streamCoachMessage.
2. `mobile-ionic/src/services/apiClient.ts:389` — **streamCoachMessage** : La première tentative appelle authorizedFetch sous la session A ; aucun AbortSignal ni identifiant de session initiale n'est conservé.
3. `mobile-ionic/src/auth/AuthProvider.tsx:48` — **endSession/startSession** : endSession efface le jeton ligne 50 ; startSession installe ensuite celui de B ligne 58, sans révoquer la promesse initiale.
4. `mobile-ionic/src/services/apiClient.ts:396` — **streamCoachMessage catch** : Un rejet de authorizedFetch déclenche sendCoachMessage(message), même après changement de session. Une erreur réseau ou une réponse HTTP non-401 retardée suffit à atteindre ce catch.
5. `mobile-ionic/src/services/apiClient.ts:553` — **authorizedFetch** : Le POST synchrone construit son bearer depuis le jeton courant B ; sendCoachMessage conserve le texte initial dans son corps JSON ligne 373.
6. `apps/api/src/infrastructure/http/app.ts:554` — **POST /api/coach/messages** : Après authentification et validation Zod, handleChatMessage reçoit req.user.sub B et le message normalisé de A.
7. `apps/api/src/core/services/coachService.ts:161` — **handleChatMessage** : Après requirePlayer et trim, le message utilisateur est enregistré sous playerId B avant toute génération LLM.
8. `apps/api/src/infrastructure/repositories/postgres/pgCoachRepo.ts:112` — **saveMessage/getRecentMessages** : INSERT paramétré de content A avec player_id B. La lecture filtre player_id ligne 101 ; GET /api/coach/messages transmet sub B, rendant ce message accessible à B tant qu'il est retenu.

### Éléments vérifiés

- `mobile-ionic/src/services/apiClient.ts:228` — setAuthToken remplace directement le champ authToken ; aucun compteur de génération ou registre d'annulation n'est présent dans le client.
- `mobile-ionic/src/App.tsx:154` — AuthGate remplace les pages par AuthPage au logout, mais AuthProvider reste monté ligne 173 et le singleton ApiClient n'est pas recréé. Le modal ne contient aucun cleanup annulant l'envoi.
- `mobile-ionic/src/services/apiClient.ts:558` — Le catch n'exclut pas les 401 : authorizedFetch appelle d'abord unauthorizedHandler, puis attend toError et rejette. Avec AuthProvider, ce handler efface normalement B avant la reprise, qui part donc sans bearer et est refusée. Une nouvelle connexion pendant l'attente de toError serait une intercalation distincte ; le scénario principal n'en dépend pas.
- `mobile-ionic/src/services/apiClient.ts:556` — authorizedFetch retourne uniquement res.ok et rejette tous les statuts non réussis ; le second bloc if (!res.ok) ligne 401 n'est donc pas atteignable dans ce chemin normal.
- `mobile-ionic/src/services/apiClient.ts:419` — reader.read, les événements SSE error ligne 443 et l'absence de message final ligne 456 se trouvent hors du catch de la première requête : ces erreurs tardives ne déclenchent pas de POST synchrone.
- `apps/api/src/infrastructure/http/app.ts:584` — La route stream vide les en-têtes avant le service ; ses erreurs métier sont ensuite émises comme événements SSE lignes 599-605. Une panne LLM tardive n'est donc pas le déclencheur HTTP supposé.
- `apps/api/src/infrastructure/http/app.ts:239` — jwtVerify authentifie chaque requête ; HS256 est imposé lignes 204-207. Les deux routes POST sont limitées en débit ; Zod impose un message trim non vide de 2000 caractères maximum lignes 160-165. Ces contrôles peuvent refuser une reprise mais ne lient pas une requête acceptée au principal de la tentative initiale.
- `apps/api/src/core/services/coachService.ts:246` — Le contexte LLM lit les quatre messages récents du joueur courant ; le message mal attribué pourrait donc aussi entrer dans le contexte de B. La purge conserve seulement 30 messages, pas une rétention illimitée.
- `apps/api/src/infrastructure/repositories/inMemory/inMemoryCoachRepo.ts:56` — La variante mémoire conserve également le playerId fourni et filtre les lectures par ce playerId ligne 47. Cette calibration confirme le même rattachement logique, sans prouver une persistance durable en mémoire.

### Blocages exacts

- SOURCE ONLY : aucun sandbox approuvé n'assure simultanément isolation réseau, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et limites de ressources/temps. Aucun code cible n'a été exécuté. Le bearer effectif du repli après intercalation A/B et l'apparition du texte dans l'historique B restent à observer ; aucune sévérité n'est attribuée.

### Validation sûre

**Fixture locale isolée :** Dans un sandbox approuvé, sans service partagé, employer deux comptes fictifs existants A/B et le texte PRIVATE-A-DUMMY. Via AuthProvider, lancer l'envoi sous A en différant le fetch initial avant réponse, fermer le modal, déconnecter A et connecter B sur la même instance ApiClient ; rejeter ensuite uniquement ce fetch par une erreur réseau, puis refaire séparément avec HTTP 503. Observer un seul POST /api/coach/messages portant bearer B et le même texte. Avec Fastify, dépôt mémoire et LLM factice locaux, vérifier seulement que GET historique authentifié B contient ce message puis arrêter ; aucune écriture durable n'est nécessaire. Contrôles négatifs : sans changement de session le bearer reste A ; un 401 initial appelle endSession et ne doit pas être présenté comme une reprise B ordinaire ; reader.read rejeté, événement SSE error et fin sans done ne doivent produire aucun POST sync. Après correctif, exiger zéro reprise après toute modification de génération de session, y compris A/logout/A. La branche PostgreSQL est établie par INSERT paramétré dans la source, mais aucune persistance déployée n'est revendiquée.


## Contrôle du nom d'hôte désactivé pour le serveur de développement Vite

Identifiant : `mobile-ionic/vite.config.ts:unrestricted-dev-host`

La configuration de développement combine host:true et allowedHosts:true. Le principal moins fiable envisagé est une page contrôlée par un tiers, dont le nom DNS serait ensuite résolu vers le serveur Vite du développeur ; la ressource visée est un module source de développement, pas une activité privée de l'API. La configuration soutient cette hypothèse mais ne démontre ni accès réseau effectif, ni DNS rebinding réussi, ni lecture navigateur. Le script de démarrage est une condition d'activation, pas une entrée attaquable. Le build et le packaging Capacitor sont distincts ; aucune exposition d'une livraison de production n'est établie.

**Hypothèse étayée par les sources**

La configuration retire explicitement la restriction de nom d'hôte du serveur Vite tout en demandant une écoute sur toutes les interfaces ; cela pourrait supprimer une défense contre la lecture de sources par DNS rebinding si les autres conditions réseau et navigateur sont réunies.

### Trace

1. `mobile-ionic/vite.config.ts:12` — **server.host** : Entrée réseau conditionnelle : le serveur de développement est configuré pour écouter sur toutes les interfaces. Une requête HTTP provenant du navigateur et portant un nom d'hôte contrôlé par un tiers est l'entrée moins fiable envisagée ; sa réception effective reste non observée.
2. `mobile-ionic/vite.config.ts:14` — **server.allowedHosts** : allowedHosts:true désactive la restriction configurée des noms d'hôte. Il s'agit de la frontière de contrôle affaiblie, pas d'une preuve de divulgation d'un module source.

### Éléments vérifiés

- `mobile-ionic/vite.config.ts:14` — La configuration contient explicitement allowedHosts:true, avec host:true ligne 12 et port:5173 ligne 13 ; aucune politique CORS personnalisée ni configuration HTTPS n'est définie dans ce fichier.
- `mobile-ionic/package.json:7` — Le script dev lance vite ; le script racine package.json ligne 8 délègue à ce script. Le script build ligne 8 est distinct.
- `README.md:106` — Le démarrage npm run dev est documenté comme Web Dev, avec localhost:5173 ligne 108 ; cela ne prouve ni démarrage actuel ni accessibilité depuis un autre réseau.
- `mobile-ionic/package-lock.json:10886` — Le lockfile déclare Vite 8.3.0 ; ce manifeste n'établit pas une version installée ou déployée, et l'implémentation framework n'a pas été vérifiée par exécution.
- `mobile-ionic/vite.config.ts:17` — Le proxy /api cible localhost:3000 avec changeOrigin:true ; il ne fournit pas de bearer et ne démontre aucun contournement d'authentification.
- `apps/api/src/infrastructure/http/app.ts:239` — authenticate appelle req.jwtVerify() et renvoie 401 sur échec ; la configuration JWT lignes 204-207 limite la signature/vérification à HS256. CORS origin:'*' lignes 200-203 ne confère pas d'identité API.
- `mobile-ionic/capacitor.config.ts:6` — Capacitor consomme dist, pas le serveur Vite de développement ; aucune équivalence avec un déploiement actif n'est démontrée.

### Blocages exacts

- SOURCE ONLY : aucun sandbox approuvé offrant réseau externe interdit, boucle locale isolée, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et budgets CPU/mémoire/processus/fichiers/disque/temps explicites. Aucun serveur, navigateur ou code cible exécuté.
- Activation réelle de cette configuration, version Vite effective, écoute effective, pare-feu, interfaces joignables et éventuel proxy filtrant Host inconnus.
- La résolution et le cache DNS du navigateur, les contrôles d'accès réseau local/private network, les permissions utilisateur et politiques de contexte sécurisé/contenu mixte ne sont pas observés. La politique de même origine/CORS peut empêcher une lecture cross-origin ordinaire ; allowedHosts:true seul ne prouve pas un rebinding conservant une origine lisible.

### Validation sûre

**Fixture locale isolée :** Uniquement après approbation d'un sandbox avec tous les contrôles requis, utiliser la version Vite effective et une copie factice de cette configuration, sans secrets ni API réelle. Servir un seul module contenant un marqueur public factice. Dans une boucle locale isolée, vérifier d'abord la réponse à un Host factice non autorisé ; cela ne valide que l'acceptation Host. Avec un navigateur jetable sans profil ni identifiants, une origine et une résolution DNS entièrement locales contrôlées, vérifier ensuite si cette origine peut lire ce seul marqueur après changement de résolution. Relever version navigateur, schéma, origine, cache DNS, contrôles private/local network et toute permission requise ; s'arrêter au marqueur. Comparer avec une liste allowedHosts explicite et une écoute loopback, sans conclure sur des données API.

**Observation par le propriétaire :** Le propriétaire relève hors de cet audit le mode réellement utilisé (dev ou assets construits), la version Vite, la configuration résolue, les interfaces et ACL/proxy applicables, ainsi que versions et politiques navigateur d'accès réseau local. Il précise si un utilisateur devrait visiter une origine tierce et autoriser un accès local. Ne contacter aucun endpoint externe ou partagé, ne collecter aucun secret et ne déduire aucun contournement JWT du proxy /api.

