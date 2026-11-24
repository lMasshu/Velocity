# Audit de sécurité — Stride Quest

## Portée et limites

**Revue des sources terminée ; validation dynamique non réalisée. Ce rapport n'atteste pas l'absence de vulnérabilités.**

- Profil : **standard**, ensemble du dépôt ; commit `2a922fd0413d7b1aefc29965d7c2226ee44e1076` et cinq fichiers déjà modifiés au début de la revue.
- Les changements initiaux ont été inclus : manifests/lockfiles API et mobile, `mobile-ionic/vite.config.ts`. Aucun fichier du dépôt modifié par l'audit.
- Aucun budget strict fixé. Les affectations et les appels de restitution sont comptabilisés dans `run-metadata.json`.
- Aucune communication avec les services déployés, aucun réseau externe, installation, build, test applicatif, navigateur ou émulateur lancé.
- Politique `sandboxed-source-and-local-only` : aucun sandbox OS conforme approuvé ; toutes les preuves de cette passe sont donc statiques. Le réseau isolé, l'environnement vide, les montages RO, les écritures confinées et les budgets complets ne sont pas garantis.
- Aucun registre CVE interrogé. Les versions des manifests ne prouvent ni celles déployées ni l'absence de dépendances vulnérables.
- Aucun audit antérieur compatible trouvé dans le répertoire dédié ; aucun résultat antérieur repris. Une passe n'épuise pas la cible.
- TLS, filtrage réseau, politiques Auth0, configuration Ollama et APK livré ne sont pas attestés. Les scripts raids ne sont pas supposés reliés à un consommateur actif.
- Provenance : `reviewed-source-manifest.json` contient les empreintes des chemins examinés ; aucune valeur secrète retenue.

## Synthèse

**0 vulnérabilité confirmée par exécution locale ; 6 pistes à valider après contre-revue indépendante ; 4 hypothèse(s) rejetée(s).**
L'absence de confirmation est une limite de preuve, pas un verdict « sécurisé ». Les pistes concernent des frontières concrètes ; aucune gravité n'est attribuée tant que les conditions décisives ne sont pas établies.

## Vulnérabilités confirmées

Aucune : le sandbox requis n'était pas disponible. Aucun résultat d'exécution n'est inventé.

## NEEDS VALIDATION

L'ordre ci-dessous est déterministe par empreinte, pas un classement de gravité. Commencer opérationnellement par la liaison de comptes et les frontières de données personnelles ; vérifier séparément la portée réelle des expositions de développement.

| Piste | Début → effet | Blocage principal |
|---|---|---|
| Dénivelé client non contrôlé avant calcul de progression serveur | `apps/api/src/infrastructure/http/app.ts:431` → `apps/api/src/infrastructure/repositories/postgres/pgPlayerRepo.ts:98` | Exécution cible interdite par le mandat SOURCE ONLY. Aucune sandbox OS approuvée réunissant réseau externe interdit, environnement vide allowlisté, sources et outils en lecture seule, écritures scratch seules et limites CPU/mémoire/processus/disque/temps n'est disponible ; le statut HTTP et le crédit persistant n'ont pas été observés. |
| Inférence adaptative possible des départs GPS via les suggestions | `apps/api/src/infrastructure/http/app.ts:431` → `apps/api/src/infrastructure/http/app.ts:397` | Exécution cible interdite : aucun sandbox approuvé garantissant réseau externe coupé, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et budgets CPU/mémoire/processus/fichiers/disque/temps bornés. Allowlist de promotion vide. |
| Pré-enregistrement local puis liaison fédérée conservant le mot de passe initial | `apps/api/src/infrastructure/http/app.ts:273` → `apps/api/src/infrastructure/http/app.ts:296` | Aucune exécution cible autorisée : absence de sandbox approuvé avec réseau isolé, environnement allowlisté, cible et outils en lecture seule, écritures scratch uniquement et limites explicites de ressources et de durée. La reconnexion après liaison et la lecture d'une activité fictive ne sont donc pas observées. |
| Publication PostgreSQL de développement : accès non autorisé à valider | `infrastructure/docker-compose.yml:10` → `infrastructure/docker-compose.yml:12` | La sélection du manifeste est établie pour le démarrage local documenté, pas pour une instance active : configuration effective, éventuels overrides, version et paramètres Docker/Compose non observés. |
| Le repli coach peut réattribuer un message de A à la session B | `mobile-ionic/src/components/GuildMasterModal.tsx:141` → `apps/api/src/infrastructure/repositories/postgres/pgCoachRepo.ts:112` | SOURCE ONLY : aucun sandbox approuvé n'assure simultanément isolation réseau, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et limites de ressources/temps. Aucun code cible n'a été exécuté. Le bearer effectif du repli après intercalation A/B et l'apparition du texte dans l'historique B restent à observer ; aucune sévérité n'est attribuée. |
| Contrôle du nom d'hôte désactivé pour le serveur de développement Vite | `mobile-ionic/vite.config.ts:12` → `mobile-ionic/vite.config.ts:14` | SOURCE ONLY : aucun sandbox approuvé offrant réseau externe interdit, boucle locale isolée, environnement vide allowlisté, cible et outils en lecture seule, écritures scratch seules et budgets CPU/mémoire/processus/fichiers/disque/temps explicites. Aucun serveur, navigateur ou code cible exécuté. |

Les traces complètes, tous les blocages et les prochaines étapes locales/propriétaire sont dans [NEEDS-VALIDATION.md](NEEDS-VALIDATION.md). Aucun trafic de test vers un déploiement n'est proposé.

## Contrôles positifs observés

- JWT HS256 signé et vérifié, expiration de sept jours, secret exigé en production (`apps/api/src/infrastructure/http/app.ts:204`, `apps/api/src/index.ts:14`).
- Auth0 : JWKS configuré côté serveur, issuer/audience/RS256 ; mot de passe scrypt salé et comparaison constante (`apps/api/src/infrastructure/auth/auth0IdentityVerifier.ts:33`, `apps/api/src/core/services/passwordHasher.ts:8`).
- Identité propriétaire issue du JWT, détail d'activité refusé aux autres joueurs, projections publiques explicites (`apps/api/src/infrastructure/http/app.ts:502`, `apps/api/src/core/entities/player.ts:35`).
- Requêtes PostgreSQL paramétrées ; index unique de référence montre par joueur ; incrément XP SQL atomique.
- Réponses coach rendues comme texte JSX, pas comme HTML/Markdown exécutant ; pas d'outil privilégié délégué au modèle identifié.

## Durcissement — pas des vulnérabilités démontrées

- Une transaction activité/XP et un outbox peuvent améliorer la récupération après panne ; aucune exploitation inter-principal ni livraison broker effective n'a été établie ici.
- Les activités sans référence externe n'ont pas de clé d'idempotence ; cela mérite une décision produit explicite, mais la possibilité de déclarer plusieurs activités ne suffit pas seule à prouver une violation du contrat.
- La déconnexion mobile efface le bearer localement sans révocation serveur ; les JWT restent conçus pour expirer à sept jours. Sans scénario source-grounded d'obtention du jeton d'autrui ou exigence de révocation établie, cette observation n'est pas présentée comme vulnérabilité indépendante.
- Les paramètres scrypt proviennent du hash stocké et ne sont pas plafonnés au-delà de leur positivité entière ; aucun chemin d'écriture de ces paramètres par un principal moins fiable n'a été identifié à cette frontière.
- Ajouter une borne explicite au nombre de coordonnées du chemin sans recording rendrait le contrat plus clair; le corps HTTP de 32 Mio constitue déjà une borne effective, donc aucune entrée infinie ni amplification superlinéaire n'est revendiquée.
- Paginer la liste des suivis et prévoir des quotas de stockage faciliterait la maîtrise des coûts; les listes non paginées et les activités persistantes ne démontrent pas seules un DoS.
- Les limites SQL de sortie ne bornent pas toutes les lignes examinées. Sans plan pathologique, volumétrie et coût partagé établis, les agrégations sociales restent une observation de durcissement, pas un candidat.
- La purge des messages intervient après succès et peut être sautée en cas d'erreur de flux. Sans preuve de croissance persistante significative sous les limites existantes, aucune vulnérabilité de stockage distincte n'est retenue.
- Restreindre les publications Compose aux interfaces voulues ; Redis et Ollama sont également publiés, mais leur accessibilité et leurs garanties runtime ne sont pas établies.
- Épingler les actions CI et images par digest, ajouter un checksum Gradle et conserver npm ci : absence d'épinglage seule non retenue comme compromission supply-chain.
- Étendre les exclusions racine aux variantes .env non locales et aux keystores Android ; aucun fichier secret réel suivi identifié dans l'inventaire ciblé.
- Limiter envPrefix aux variables publiques nécessaires ; aucun secret Mapbox effectif lu ni fuite de secret démontrée.
- Réduire les chemins FileProvider et définir une politique Android de sauvegarde adaptée ; aucun grant abusif ni extraction de sauvegarde démontré.
- La présence de dépendances à plages de versions et de scripts d'installation ne démontre pas une vulnérabilité ; aucune affirmation CVE ni version déployée déduite des manifests.
- Clarifier dans l'interface que pause/fin du journal sportif ne désactive pas le suivi de position de la carte ; ne pas assimiler la conservation Ionic entre onglets à une fuite inter-compte.
- Documenter les fournisseurs de repli et renommer offline-line ou prévoir un mode strict sans appels externes : ce repli tente encore Open-Meteo. Aucun engagement de confidentialité violé n'a été trouvé.
- Une annulation propagée aux requêtes de génération éviterait des recalculs après fermeture ; aucun effet non autorisé sur un autre principal n'est établi.
- Réduire les permissions santé WRITE inutilisées et, si Health doit être enregistré, sa surface native d'écriture : la bibliothèque expose saveSample, indépendamment de l'usage lecture seule du produit. Pas de violation d'autorité prouvée sans appelant non fiable et grant OS.
- Préférer un échec fermé au repli addJavascriptInterface ou imposer explicitement un WebView compatible ; le repli n'applique pas les contrôles origine/main frame du chemin moderne. Aucun contenu attaquant atteignant ce chemin n'a été établi.
- allowBackup=true et chemins FileProvider larges ne prouvent pas à eux seuls une fuite inter-application ; ne pas les transformer en constat sans lecteur moins autorisé et accès effectif.
- Le bearer dans localStorage n'est pas à lui seul une fuite : aucun lecteur inter-origine ou inter-application moins autorisé n'a été établi.
- allowBackup=true et les chemins FileProvider larges méritent une réduction de surface, mais ne démontrent pas seuls un accès non autorisé ; le provider est non exporté et les grants effectifs ne sont pas établis.
- Les clés de dédoublonnage santé sont correctement séparées par playerId ; cette séparation ne lie toutefois pas les tâches en vol à une session.
- Partager les générations hebdomadaires en cours (single-flight) et propager l'annulation SSE améliorerait la robustesse. Ces deux observations n'ont pas établi une vulnérabilité de disponibilité dans cette passe ; aucun DoS n'est revendiqué.

## Couverture

- 24 unités déterministes ; blocked=2, candidate=12, covered=10.
- `covered` signifie que l'invariant assigné a été tracé dans les sources ; ce n'est pas une certification runtime.
- `candidate` conserve la trace de chasse, même lorsqu'une décision indépendante existe ; consulter `independent_decisions` pour le verdict final.
- La vague 2 a ajouté les sorties vers fournisseurs géographiques et le cycle de collecte GPS après critique indépendante.
- Une première critique finale a ouvert une troisième vague sur la liaison de session lors du repli des conversations coach.
- La contre-expertise a ensuite révélé des sources natives installées accessibles par chemins explicites. Une quatrième vague a rouvert l'unité Android, archivé l'ancien faux blocage et réexaminé les contrôles du bridge et des plugins.
- Critique post-vague et critique finale distinctes : aucune nouvelle unité ni réaffectation acceptée lors de la critique finale.
- Aucune unité différée ou hors périmètre parmi les surfaces source visibles retenues. Les inconnues sur le manifeste fusionné, le comportement OS/runtime et la provenance des bundles livrés restent explicites ; les sources natives installées ont été examinées.
- Exclusions motivées : code kernel/mémoire native personnalisé non identifié ; contrôle cloud IAM/managed storage sans déploiement correspondant visible ; aucun service externe ou environnement de production inspecté.

### Unités bloquées

- **mobile-ionic / Access control** : Packaging uniquement : aucun manifeste fusionné ni APK livré vérifié. Le propriétaire doit examiner hors ligne le manifeste final, les composants/permissions, les assets capacitor.config.json et capacitor.plugins.json et la variante release effectivement distribuée. Le registre source actuel omet Health malgré sa liaison Gradle. Vérifier dans l'APK si Health est réellement enregistré ; ne pas affirmer que ses opérations sont exposées au bridge livré sur la seule présence de ses sources. Aucun runtime exécuté conformément au mandat source-only. La version et les capacités du WebView livré déterminent l'utilisation de WEB_MESSAGE_LISTENER ou du repli legacy ; aucune exploitation du repli n'est démontrée.
- **mobile-ionic / Injection** : L'équivalence entre les bundles Android référencés dans assets/public/index.html et les sources TypeScript examinées n'est pas établie. Fournir la provenance du build/sync et le contenu de l'APK livré avant d'étendre la conclusion d'absence de sink dynamique à cette variante. Aucun test de navigateur ou WebView autorisé ; aucune XSS confirmée ni hypothèse de sink généré actif n'est retenue.

Le registre `coverage-ledger.json` est la source de vérité pour les chemins, propriétaires de contrôles, essais, hypothèses et limites. Les validateurs vérifient sa structure, pas la sécurité de l'application.
