# Checklist alpha — Stride Quest

## Périmètre convenu

- Enregistrer et sauvegarder une course.
- Réussir un défi du jour.
- Contribuer à un défi collectif.
- Discuter avec ses amis.
- Découvrir des personnes via les suggestions existantes, sans sorties organisées.
- Former une équipe, se mesurer au classement hebdomadaire et affronter une autre équipe en duel ([#150](https://github.com/lMasshu/strave-like-rpg/issues/150)). La discussion d’équipe, les saisons et les récompenses viendront dans une itération ultérieure.

## Règle obligatoire de clôture

À la complétion de **chaque tâche**, mettre à jour **ce document et `AGENTS.md` dans la même livraison** :

1. Vérifier les critères de validation avant de cocher la tâche.
2. Décrire le résultat et les preuves de validation (tests, commandes ou vérification sur téléphone).
3. Renseigner **Fait par : @nom_user_github** et **IA / modèle utilisé**, ou `sans IA`.
4. Mettre à jour dans `AGENTS.md` les informations pertinentes sur l'état du projet, son architecture et ses conventions.

Ne pas inventer d'attribution. Un code présent mais non validé reste **à vérifier**, pas terminé.

## État de cette checklist

Inventaire établi par lecture de `develop` au commit `30d766c`. **À vérifier** désigne un parcours déjà câblé à recetter ; **à faire** désigne un livrable manquant. Toutes les tâches ci-dessous sont bloquantes pour le périmètre convenu. Les preuves et attributions seront renseignées à la clôture.

## Validation locale

- Après un pull qui modifie un `package-lock.json`, réinstaller les dépendances du paquet concerné avant de lancer les vérifications.
- `npm run check` lance Prettier, ESLint, les tests unitaires et les builds frontend et API. Le bilan signale que les suites PostGIS et Cypress sont ignorées dans ce mode.
- `npm run check -- --recette` lance aussi les tests sur une base PostGIS jetable et les scénarios Cypress sur une prévisualisation locale avec API simulée. Ce mode utilise Docker, Chrome et le binaire Cypress.
- La recette de course `recette-course.cy.ts` s’exécute séparément avec sa propre API et une base de test dédiée. Pour une API sur un port différent, régler `VITE_API_BASE_URL` côté frontend et renseigner la même adresse avec `--expose apiRecette=http://127.0.0.1:3419` côté Cypress.
- Pour une recette entre joueurs, vérifier la connexion des comptes sur l’instance de recette et utiliser un profil de navigateur distinct par compte. Rejouer les actions des deux côtés et vérifier l’état après relance.

**Validation de la commande sur Windows.** Après synchronisation avec `develop`, le formatage, le lint et les deux builds passent. Le mode recette exécute 520 tests frontend, 310 tests API avec PostGIS et 22 scénarios Cypress sous Chrome. Les cinq scénarios de course passent séparément sur une API et une base jetables. Travail local de @lMasshu avec Codex (GPT-6).

## Tâches restantes

### Recette transversale de l’interface

Sous Chrome, `ux-navigation.cy.ts` vérifie le fondu sur les cinq onglets du bas, y compris au retour sur un onglet déjà visité. Le scénario vérifie aussi que toucher l’onglet actif ou activer la réduction des animations évite de relancer le fondu.

Sous Chrome, `ux-navigation.cy.ts` vérifie le centrage du titre d’accueil à 1 px près et son espacement avec les boutons à 320, 375, 403 et 1280 px. Le même scénario bascule le mode sombre dans les paramètres et vérifie que le choix persiste à la réouverture de l’accueil.

- [ ] **À vérifier sur Android — Gestes et navigation du [plan UX](superpowers/plans/2026-11-28-ux-19-criteres.md).**
  - **Preuve navigateur** : Cypress sous Chrome vérifie les états de chargement à 320 et 390 px (décalage du repère ≤ 4 px), la fiche de parcours, le sous-menu desktop, le voile du coach, l’indice de défilement et l’annulation de « Tout lire ».
  - **Reste à vérifier sur téléphone** ([#49](https://github.com/lMasshu/strave-like-rpg/issues/49)) : glissement et élévation du panneau, inertie, recentrage GPS, reprise hors ligne, mouvements réduits et bouton système Retour. L’APK debug a été compilé et sa signature vérifiée ; la recette sur appareil reste ouverte. **Travail local : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Écarts corrigés sur Samsung (30/11/2026)** : la carte redemandait à chaque montage les polygones de raid (592 Ko mesurés) ; ils sont désormais réutilisés depuis le cache local. Le suivi GPS et le flux de raids des onglets Ionic s’arrêtent hors écran, et le rythme réel distingue « Précision GPS insuffisante » d’une réelle perte de signal. Tests mobile et builds verts ; la recette complète sur téléphone reste ouverte. **Fait par : @lMasshu** · **IA / modèle : DeepSeek V4.1 Flash Free (OpenCode)**.

### 1. Préparer un environnement alpha reproductible

- [ ] **À faire — Déployer une instance de recette et distribuer un build Android.**
  - **Point de départ** : [guide Android](build-android.md), `infrastructure/docker-compose.yml`, `database/init.sql` et `database/migrations/`.
  - **À livrer** : procédure de déploiement API/PostGIS et de mise à niveau d'une base existante, build Android pointant vers l'API de recette en HTTPS, deux comptes de test et un défi collectif de recette accessible.
  - **Validation attendue** : installer le build sur un téléphone, se connecter avec les deux comptes et retrouver les données après redémarrage de l'API. Vérifier l'initialisation sur base vide et les migrations sur une base existante de recette.
  - **Preuve locale ([#43](https://github.com/lMasshu/strave-like-rpg/issues/43))** : après application de la migration PostgreSQL `002_coach_guild_master.sql`, inscription HTTP 201 et reconnexion HTTP 200 après redémarrage de l'API. Le démarrage sans `DATABASE_URL` est refusé en production. La recette sur téléphone reste à faire. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.

### 2. Enregistrer et sauvegarder une course

- [ ] **À vérifier — Recetter la chaîne GPS → sauvegarde → historique et corriger les écarts.**
  - **Automatisation** : le job Cypress utilise une API, PostGIS et RabbitMQ éphémères. Les parcours vérifient le premier affichage de Carte, la course et son historique, les reprises de quête et le quota, ainsi qu’un lot de raid repris après redémarrage du worker. Validation locale : 9 scénarios Cypress ciblés, 509 tests mobiles et 303 tests API avec PostGIS. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Fiabilité CI ([#62](https://github.com/lMasshu/strave-like-rpg/pull/62))**. Les trois specs Cypress ont chacune leur environnement. Le test de régression du suivi vérifie que la pause et la fin conservent l’heure du clic sur « Terminer », même lorsque la confirmation est différée. Chaîne locale validée avec 510 tests mobile, 303 tests API avec PostGIS, le formatage, le lint et les deux builds. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2**.
  - **Suivi pendant une sortie Android** : à l’écran, les points viennent du suivi Capacitor classique ; quand l’app est masquée, le service Android déjà démarré prend le relais. Les tests couvrent les deux transitions et l’ignorance des points du fournisseur inactif (56 tests ciblés réussis). Déplacement réel et verrouillage à vérifier. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Existant** : `mobile-ionic/src/features/map/Map.tsx` envoie l'enregistrement à `POST /api/activities` ; l'API expose `GET /api/activities/me`.
  - **Validation attendue** : sur téléphone, accorder la permission GPS, courir, mettre en pause, reprendre et sauvegarder. Après relance, l'historique affiche une seule activité avec le tracé et des métriques cohérentes. Tester aussi le GPS refusé et la coupure réseau au moment de l'envoi : l'échec est visible, la course reste récupérable et le réessai ne crée pas de doublon.
  - **Preuves hors ligne** : tests IndexedDB de conservation et de fusion par UUID, test API d'envois concurrents sans double course ni double XP. Recette de fermeture et réouverture hors ligne encore à faire sur téléphone.
  - **Correctif XP ([#45](https://github.com/lMasshu/strave-like-rpg/pull/45))** : le test HTTP reproduit l’échec du premier crédit puis vérifie le gain unique au réessai. Le test PostGIS vérifie l’annulation de l’insertion en cas d’échec et le crédit unique lors de deux réessais concurrents. Chaîne locale validée : 421 tests mobile, 175 tests API avec PostGIS, formatage, lint et builds. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Correctif des refus de synchronisation ([#45](https://github.com/lMasshu/strave-like-rpg/pull/45))** : les tests vérifient que le refus définitif reste visible avec son motif dans l’historique, sans nouvel envoi ni XP affiché. Une panne réseau ou API conserve la course en attente pour un réessai. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Recette navigateur de bout en bout et correctifs (30/11/2026)** :
    - **Écart corrigé — tracé absent de l'historique** : chaque sortie affiche désormais son tracé réel (`ActivityTrace.tsx`, calcul dans `services/traceProjection.ts`) ; rien pour une séance de montre ou une course pas encore synchronisée.
    - **Écart corrigé — GPS refusé invisible** : l'écran Enregistrer n'avertissait pas le joueur (erreur affichée seulement en quête ou dans la console de débogage). Il affiche maintenant l'alerte « Localisation refusée » avec un bouton **Réessayer**, et **Démarrer** est désactivé tant que la permission manque.
    - **Preuve** : `mobile-ionic/cypress/e2e/recette-course.cy.ts`, exécuté sous Chrome contre l'API locale réelle et PostgreSQL, GPS simulé (course de ~11,5 km/h à Amiens) : **3/3 réussis**. (1) Démarrer → pause → reprendre → terminer → enregistrer : une seule activité en base, avec tracé, distance et durée active cohérentes (pause non comptée) ; l'historique affiche une seule sortie avec son tracé, aussi après relance. (2) Coupure réseau à l'envoi : course conservée sur l'appareil, « En attente de synchronisation » après relance hors réseau, puis envoyée une seule fois au retour du réseau, sans doublon après plusieurs relances. (3) GPS refusé : alerte visible, Démarrer désactivé.
    - **Chaîne locale** : format et lint sans avertissement, **477 tests mobile**, build Vite, build API, **290 tests API avec PostgreSQL** (`TEST_DATABASE_URL`).
    - **Reste à faire sur téléphone** : permission GPS native Android, course avec le GPS réel, fermeture et réouverture de l'appli hors ligne. Tant que cette recette n'est pas faite, la tâche reste **à vérifier**.
    - **Fait par : @à_confirmer** (identifiant GitHub de Mathieu SUEUR) · **IA / modèle : Claude Opus 5.5 (Claude Code)**.
  - **Affinage du parcours (30/11/2026, choix validés par Mathieu SUEUR)** :
    - **Sport choisi avant le départ** (Course, Marche, Randonnée, Vélo) : enregistré comme `activityType` (statistiques par sport et contrôle anti-triche justes) ; vitesse en km/h pour le vélo. Auparavant, toute sortie était enregistrée comme « course ».
    - **Fenêtre de fin** : « Terminer » met en pause ; **Annuler** reprend la course (elle effaçait la sortie sans confirmation) ; **Supprimer la sortie** demande une confirmation ; l'heure de fin est celle du clic sur « Terminer ».
    - **Après l'enregistrement** : ouverture directe de l'historique du profil, la sortie en haut (en attente de synchronisation si hors ligne).
    - **Suivi écran éteint** : plugin `@capgo/background-geolocation` 8.6.5 (service Android au premier plan avec notification « Stride Quest — sortie en cours »), `android.useLegacyBridge: true`, plugin déclaré par `npx cap sync android`.
    - **Preuves** : recette Cypress sous Chrome contre l'API réelle et PostgreSQL **5/5** (parcours complet avec ouverture de l'historique, coupure réseau, GPS refusé, sortie à vélo enregistrée en `bike`, « Annuler » qui reprend la course) ; **501 tests mobile** après mise à jour sur `develop` (dont le basculement de suivi simulé), lint sans avertissement, build Vite, build API, **290 tests API avec PostgreSQL**.
    - **Non vérifié** : la compilation Android native du plugin (pas de JDK 21 / Android Studio sur le poste) et tout le comportement sur téléphone — notification, positions écran éteint au-delà de 5 min, permission de notification Android 13+. À couvrir lors de la recette téléphone.
    - **Fait par : @à_confirmer** (identifiant GitHub de Mathieu SUEUR) · **IA / modèle : Claude Opus 5.5 (Claude Code)**.
  - **Choix du sport sur une page intermédiaire (01/12/2026, demandé par Mathieu SUEUR)** :
    - « Enregistrer » et « Démarrer une sortie » ouvrent `/enregistrer/sport` : Course, Vélo, Marche, Randonnée (pas de natation, uniquement par montre ; pas de type « Autre » côté API). « Lancer l'activité » ouvre la vue Statistiques avec la sortie démarrée, et l'en-tête affiche le vrai sport (il indiquait toujours « Course à pied »). Pendant une sortie ou une quête, ces entrées ramènent à la sortie en cours.
    - **Preuves** : recette Cypress sous Chrome contre l'API réelle et PostgreSQL **6/6** (nouveau parcours : accueil → Randonnée → statistiques, retour par l'onglet pendant la sortie, sortie enregistrée en `hike`, retour arrière sans relance) ; `npm run check` vert : **529 tests mobile**, lint sans avertissement, builds, **291 tests API**.
    - **Non vérifié** : le parcours sur téléphone.
    - **Fait par : @à_confirmer** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.
  - **Cap du téléphone sur la carte (07/12/2026, demandé par Mathieu SUEUR)** :
    - Sur la vue Carte, une flèche centrée sur la position indique le cap du haut de l’écran et suit la rotation du téléphone sans attendre de nouveau point GPS. Pastille neutre sans cap absolu fiable : pas de capteur, orientation relative (iOS, navigateur de bureau), pose inexploitable, vue Carte quittée ou appli masquée. Le sens du déplacement GPS ne tourne plus le marqueur. Pastille et flèche, blanches cernées de sombre, se détachent du tracé lime.
    - **Preuves** : tests du calcul (quart de tour, téléphone redressé, paysage, passage par le nord), du hook (bruit à l’arrêt, perte et retour du cap, arrêt hors de la vue Carte et en arrière-plan) et de la page Carte. Captures sous Chrome en clair et en sombre avec une orientation simulée : un quart de tour du cap tourne la flèche d’un quart de tour, la flèche garde sa direction géographique quand la carte pivote, et la pastille reste affichée sans orientation. `npm run check` vert : **1 362 tests mobile**, lint sans erreur (un avertissement préexistant dans `TrophyMedal.tsx`), builds, **594 tests API** (PostGIS ignoré).
    - **Non vérifié** : orientation à l’arrêt et en mouvement sur un téléphone Android réel.
    - **Fait par : @à_confirmer** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

### 3. Réussir un défi du jour

- **Difficulté et points quotidiens.** La configuration côté API définit la rotation, les badges et le barème de 175, 200 et 225 points de progression. Vérifier en recette le cumul défi du jour + sortie, le réessai sans double crédit, la reprise après coupure réseau et la confirmation de la natation. Pour Découverte, vérifier l’aller obligatoire, le retour facultatif et la carte indisponible sans itinéraire.

- [ ] **À vérifier — Recetter un défi du jour avec le GPS réel et corriger les écarts.**
  - **Existant** : `questGenerator.ts` génère le parcours ; `QuestRunHud.tsx` et `useQuestRun.ts` suivent la progression.
  - **Validation attendue** : générer et démarrer un défi du jour, atteindre les points requis et constater le résultat final sur téléphone avec la simulation désactivée. Vérifier qu'un passage hors rayon, l'abandon et l'expiration ne valident pas le défi.
- [ ] **À vérifier — Proposer les trois défis du jour et appliquer le quota par compte.**
  - **Plan** : [Quêtes GPS alpha](superpowers/plans/2026-11-26-alpha-quete-gps.md).
  - **À livrer** : trois cartes visibles dans Défis (Boucle, Découverte et Distance libre), cibles ajustées au niveau du joueur et pastille tant que le défi du jour est à réaliser ; état quotidien conservé par l'API. Seul un défi du jour réussi consomme le quota.
  - **Validation attendue** : réussir chacun des trois modes sur téléphone avec le GPS réel ; vérifier qu'un même compte ne peut pas dépasser le quota depuis deux appareils, même après relance ou réessai réseau.
  - **Distances** : vérifier que le tracé lancé correspond à la longueur affichée avant démarrage ; pour Découverte, vérifier qu'il s'agit de la distance aller. Le défi Distance libre doit afficher sa cible exacte.
  - **Confirmation différée** : les tests API et PostgreSQL couvrent une tentative remplacée confirmée un autre jour, sans consommer le quota du jour courant. Recetter la reprise automatique après coupure réseau sur téléphone.
  - **Correctif de reprise et d’échéance ([#45](https://github.com/lMasshu/strave-like-rpg/pull/45))** : les tests IndexedDB couvrent le redémarrage hors ligne avant et après l’échéance, la conservation du jour d’origine, l’absence de renvoi après succès et le rejet d’un relevé hors délai. Les tests de Défis vérifient le rafraîchissement à l’échéance et au retour au premier plan. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
  - **Départ et reprise** : les tests couvrent le blocage du démarrage avec GPS imprécis, la reprise d'une étape sans réinitialiser l'échéance et le rejet définitif d'une preuve. Sur téléphone, vérifier le recalcul si le départ est éloigné, le marqueur du prochain objectif, le retour à Défis puis la reprise après fermeture.
  - **Découverte de l'écran** : tester qu'un nouveau joueur trouve les défis du jour en premier, puis qu'une tentative active ou une réussite remplace les actions de lancement. L'aperçu du défi collectif doit rester identifiable comme démonstration.
  - **Preuves disponibles** : chaîne CI locale verte au commit `ab3f2f4` — format et lint sans erreur, **421 tests mobile**, build Vite, **173 tests API avec PostgreSQL** (`TEST_DATABASE_URL`, migrations `004_daily_quests.sql` et `005_daily_quest_attempt_history.sql` appliquées) et build TypeScript. Les tests couvrent le lancement en un clic depuis Défis, le passage au suivi GPS sur la carte, la validation d'objectif, les appels concurrents, la confirmation différée, le rejet définitif d'une preuve, le blocage d'un départ GPS imprécis, la reprise d'une étape et l'ordre de l'écran Défis. **Recette GPS Android non effectuée** : les deux items restent à vérifier.
  - **IA / modèle utilisé** : OpenAI / GPT-6.2 Sol pour l'implémentation initiale, DeepSeek V4.1 Flash Free (OpenCode) pour les correctifs UX et la validation. **Fait par** : @lMasshu.

### 4. Contribuer à un défi collectif

- **Recette worker RabbitMQ** : suivre la [fiche Samsung](recette-raid-rabbitmq-android.md). Broker arrêté : `202 pending`. Après redémarrage : reçu confirmé, puis même reçu au réessai. Validation locale : 477 tests mobile, 213 tests API avec PostGIS, formatage, lint et les deux builds. Les coupures en sortie GPS restent à recetter sur téléphone. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
- **Intégration de `develop` (`f3a389c`)** : le raid réutilise le sélecteur de sport et le suivi GPS de la sortie. Chaîne locale verte : 503 tests mobile, 302 tests API avec PostGIS, formatage, lint et builds. Le suivi écran éteint avec contribution au raid reste à recetter sur Samsung. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.

- **Implémentation et recette** : voir le [plan du raid en direct](superpowers/plans/2026-11-30-raid-temps-reel.md). Le raid utilise les relevés de l’enregistrement en direct et une file hors ligne indépendante. **Preuves automatisées** : 476 tests mobile, 212 tests API avec PostGIS, lint, formatage et builds validés. Les tests couvrent notamment le renvoi d’un lot, les coups concurrents, la contribution après victoire, la limite de sept jours, le flux SSE authentifié et l’indépendance de l’activité sauvegardée. La recette Android à deux comptes et le calibrage terrain restent ouverts. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.

- [ ] **À vérifier sur Android — Recetter l’attribution des contributions des enregistrements GPS en direct.**
  - **Existant** : `/api/raids/batches` vérifie les lots et confirme les contributions dans la même transaction que la progression collective du défi. La sauvegarde ou la suppression de la sortie est indépendante.
  - **Validation attendue** : avec PostGIS, une course éligible fait progresser le défi exactement une fois, y compris en cas de réessai ; une course hors zone ou hors période ne change rien ; deux contributions simultanées sont toutes deux comptées et la progression ne dépasse jamais l’objectif.
- [ ] **À vérifier sur Android — Recetter le défi collectif en cours et le bilan personnel.**
  - **Existant** : la carte montre les limites des zones et la cible de l’enregistrement ; Défis affiche les défis collectifs en cours et récents.
  - **Validation attendue** : les deux comptes voient le même défi collectif et la même progression après actualisation ; après sa course, le contributeur voit sa contribution confirmée. Vérifier aussi l'état sans défi collectif en cours.
  - **Correctif — statut du défi sur l’en-tête des statistiques (09/12/2026)** : pendant une sortie, le statut du défi collectif s’affichait à côté des onglets Statistiques et Carte, sur plusieurs lignes, et recouvrait le nom du sport et les badges « GPS Optimal » et « En cours ». Il passe désormais sur une ligne pleine largeur sous les onglets. L’écran Statistiques et les bannières de la carte partent du bas réel de cette rangée.
    - **Preuves** : mesures sous Chrome à 320, 360, 390 et 412 px, en clair et en sombre, avec « Provence-Alpes-Côte d’Azur ». Le statut tient sur deux lignes, de 53 à 100 px, et l’écran Statistiques commence à 104 px. Sur la carte, la bannière du parcours suivi commence à 114 px. Nouveau scénario Cypress dans `ux-navigation.cy.ts` (11/11) : il échoue avec l’ancienne mise en page. `npm run check` vert.
    - **Non vérifié** : affichage sur un téléphone Android réel.
    - **Fait par : @à_confirmer** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

### 5. Découvrir des personnes et discuter avec ses amis

- [ ] **À vérifier — Recetter les suggestions et le suivi entre joueurs.**
  - **Implémentation locale**. Les cartes et l’en-tête d’une conversation ouvrent le profil public du joueur. Il affiche la date d’inscription, les abonnés, les abonnements, le niveau et la progression. Suivre le joueur donne accès à son nombre de sorties, à sa distance et à sa durée d’activité sur les 30 derniers jours. Le profil montre aussi son sport pratiqué, également visible dans les listes de joueurs. Ses trophées acquis et ses records (plus longue sortie, plus gros dénivelé, meilleure série, défis du jour réussis) sont réservés à ses abonnés, et à ses amis réciproques si son compte est privé. Les suggestions ont un état vide et un état d’erreur avec réessai.
  - **Recette**. Avec deux comptes A et B, enregistrer une sortie GPS chacun avec des départs proches. Dans **Amis → Communauté**, ouvrir B depuis les suggestions d’A. Suivre B, recharger son profil et vérifier ses trophées et ses records, puis arrêter de le suivre et recharger à nouveau : une invitation à le suivre remplace ses trophées. Revenir aux suggestions et vérifier que B est de nouveau suggéré. Pour l’état vide, utiliser un compte sans sortie GPS, sans abonné qu’il ne suit pas et sans ami réciproque : la carte propose alors d’enregistrer une sortie. Pour l’erreur, bloquer la requête à `/api/friends/suggestions` avec les outils du navigateur, revenir dans Amis, puis débloquer la requête et cliquer sur **Réessayer**.
- [ ] **À vérifier — Recetter la messagerie privée entre amis.**
  - **Implémentation locale**. Les comptes qui se suivent mutuellement ont accès à une conversation dédiée. L’API revérifie la relation à la lecture et à l’envoi. Le stockage PostgreSQL nécessite la migration `012_private_messages.sql` sur une base existante. L’historique survit à une rupture du suivi et redevient accessible quand le suivi est de nouveau réciproque.
  - **Recette**. Depuis deux sessions, A et B se suivent puis ouvrent **Discuter** dans leurs profils respectifs. Envoyer deux messages et vérifier leur ordre dans les deux sessions, puis fermer et rouvrir l’app pour retrouver l’historique. Vérifier que le bouton d’envoi reste désactivé avec des espaces seuls. Couper la connexion pendant un envoi, rétablir le réseau et utiliser **Réessayer l’envoi**. Le texte reste visible en cas d’échec et apparaît une seule fois dans l’historique après réessai. Avec un compte C sans suivi réciproque, ouvrir l’URL de la conversation et vérifier le refus d’accès.
  - **Réception et lecture**. Utiliser deux profils de navigateur pour isoler les sessions. Après application de `013_private_message_reads.sql` sur une base existante, envoyer un message de A vers B puis ouvrir l’application avec B. Vérifier le badge **Messages** et la notification **Ouvrir** sur l’accueil. Dans la boîte de réception, vérifier l’aperçu et le compteur de la conversation. Dans l’échange, le nom de A apparaît à gauche chez B et sa réponse à droite sous « Toi ». Chez A, les côtés sont inversés. Revenir à l’accueil puis relancer B pour vérifier la disparition du badge du message lu.
  - **Retour depuis la messagerie**. Depuis l’accueil, ouvrir Messages et appuyer sur la flèche. Vérifier le retour direct à Accueil. Répéter depuis la notification de message. Depuis le profil personnel, ouvrir Messages puis une discussion. Les flèches doivent ramener à **Messages → Accueil**. Répéter depuis Amis et vérifier le retour **Messages → Amis**. Depuis la recherche d’amis, passer par un profil et utiliser **Profil → Amis** pour retrouver la recherche. Depuis une discussion, ouvrir le profil par le nom du joueur, recharger la page, puis vérifier que **Discussion** ramène à la même conversation.
  - **Tests automatisés**. `friendMessagesRoutes.test.ts` couvre les droits, les deux sens d’échange, la validation et le retrait du suivi. `pgRepositories.integration.test.ts` couvre la persistance et les réessais concurrents sur PostGIS. `social.cy.ts` couvre la navigation et la relance dans le navigateur.
  - **Vérification locale du retour contextuel**. Sous Chrome à 320 px, les deux scénarios de `social.cy.ts` confirment le retour à Accueil depuis le profil personnel et à Amis depuis la page Amis. Le premier mesure aussi l’avatar à 32 × 32 px et vérifie le retour après rechargement du profil public pendant la discussion.
  - **Correctif — onglet Amis après une conversation (09/12/2026)** : une conversation ouverte depuis Messages (accueil ou profil personnel) ou depuis une notification devenait la page de l’onglet Amis. Après un retour, par la flèche du navigateur, le geste du téléphone ou les boutons de l’application, toucher Amis rouvrait la conversation, ou le profil ouvert depuis elle. L’onglet rouvre désormais la liste des amis ; une discussion lancée depuis un profil de l’onglet Amis y reste.
    - **Preuves** : nouveau scénario Cypress dans `social.cy.ts` (Accueil → Messages → conversation → profil → trois retours du navigateur → Amis) : il échoue sans le correctif, l’onglet ouvrant `/amis/<id>/messages`. Tests Vitest de `estPageDeMessagerie`. `social.cy.ts` et `ux-navigation.cy.ts` réussis sous Chrome, `npm run check` vert.
    - **Non vérifié** : geste de retour sur un téléphone Android réel.
    - **Fait par : @à_confirmer** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.
  - **Correctif — nom centré dans la conversation et le profil (09/12/2026)** : le nom du joueur en haut d’une conversation et le titre « Profil du joueur » suivaient le bouton retour, à gauche. Ils sont centrés dans la barre, comme le titre des onglets. Quand la place manque, avec un bouton retour large sur un écran étroit, ils se collent au bouton plutôt que de couper le nom ; « Profil du joueur » n’est plus coupé après « Discussion ». La largeur à partir de laquelle le centrage est exact dépend des polices du système.
    - **Preuves** : mesures sous Chrome (Windows) à 320, 360 et 390 px. Centre exact à 360 et 390 px dans la conversation et sur le profil ; à 320 px, décalage de 20 px dans la conversation et de 16 px sur le profil ouvert depuis elle, sans chevauchement. Avec les polices de la CI Linux, la conversation est encore décalée de 7 px à 360 px. Un pseudo de 40 caractères est coupé par des points de suspension sans déborder. Le scénario Cypress de `social.cy.ts` calcule la position attendue à partir des largeurs réelles, de 320 à 1 280 px : il échoue avec l’ancienne mise en page.
    - **Non vérifié** : affichage sur un téléphone Android réel.
    - **Fait par : @à_confirmer** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

- [ ] **À vérifier : recetter les discussions de groupe et le « Nouveau message ».**
  - **Implémentation locale**. Le bouton « Nouveau message » de **Messages**, dans les deux onglets, ouvre le choix des amis réciproques : un seul ami ouvre la conversation privée, deux à vingt-quatre créent un groupe de 3 à 25 membres, avec un nom facultatif (sans nom, chaque membre voit les pseudos des autres membres qu’il voit). L’onglet **Groupes** (`/messages?onglet=groupes`) liste les discussions ; chacune a ses infos (renommage, ajout d’amis, départ) et la pastille Messages compte aussi les non-lus des groupes. Règles et routes : [« Discussions de groupe »](api-reference.md#discussions-de-groupe). Schéma : section qui suit `private_messages` dans `database/init.sql`, et `044_discussions_groupe.sql` sur une base existante. Pas de push Android ni de notification dans la cloche pour les groupes.
  - **Recette**. Un profil de navigateur par compte. A suit B et C, qui le suivent en retour ; C ne suit pas encore B. Depuis **Messages**, toucher « Nouveau message » : avec B seul, « Discuter » ouvre la conversation privée et la flèche ramène à Messages. Cocher B et C : le champ du nom propose « B et C ». Créer un premier groupe sans nom : A y lit « B et C », B y lit « A et C ». Créer « Sortie du dimanche » : les trois comptes voient l’événement de création sans non-lu. Échanger des messages depuis les trois sessions et vérifier le même ordre partout, l’auteur sur les bulles reçues, la pastille Messages et l’indicateur de l’onglet Groupes, puis leur disparition après lecture et relance. B renomme le groupe : l’événement apparaît chez tous. B bloque C : chez B, les messages et la présence de C disparaissent, tandis que C reste membre et que l’échange continue pour A ; débloquer et vérifier le retour des messages à leur place. C quitte le groupe après confirmation : la discussion sort de sa liste et A et B lisent son départ. A réajoute C : C ne lit qu’à partir de son ajout. Couper le réseau pendant un envoi puis le rétablir : le message n’apparaît qu’une fois. Sur téléphone, vérifier aussi le clavier (derniers messages visibles, champ qui reste ouvert pendant l’envoi) et qu’un message de groupe ne déclenche aucune notification push.
  - **Tests automatisés**. API : `groupChatRules.test.ts`, `groupChatService.test.ts`, `groupChatRoutes.test.ts`, `friendMessagesRoutes.test.ts` (compteur des non-lus) et `pgGroupChatRepo.integration.test.ts` sur PostGIS. Mobile : écrans de `features/friends/groupChats/`, `Messages.test.tsx`, conversation partagée (`FriendConversation.test.tsx`), `groupChatsDto.test.ts` et `apiClient.groupChats.test.ts`. Navigateur : `social.cy.ts` (API simulée) et `recette-groupes.cy.ts` (API réelle, job CI dédié).
  - **Fait par : @AlexisPonceyValdemar** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

- [ ] **À vérifier : recetter les réponses, modifications et suppressions de messages.**
  - **Implémentation locale**. Dans une conversation privée ou de groupe, un appui long (clic droit sur ordinateur, ou Entrée sur une bulle au clavier) ouvre le menu du message : « Répondre », « Copier », « Modifier » (ses messages, pendant 15 minutes) et « Supprimer pour tout le monde » (ses messages, après confirmation). Glisser une bulle vers la droite répond. Règles et routes : sections messagerie et [« Discussions de groupe »](api-reference.md#discussions-de-groupe) du contrat d’API. Schéma : `045_reponses_messages.sql` sur une base existante.
  - **Recette**. Deux puis trois comptes, un profil de navigateur chacun. En privé, B répond à un message de A par le menu, puis par un glissement sur téléphone : la citation apparaît chez les deux et la toucher ramène au message cité. A copie un message et le colle ailleurs. A modifie un message récent : « Modifié » apparaît chez B dans les 5 s ; après 15 minutes, « Modifier » n’est plus proposé. A supprime un message que B n’a pas lu : « Message supprimé » remplace le texte chez les deux et la pastille de B baisse. Une réponse à ce message affiche « Message supprimé » dans sa citation. En groupe, refaire une réponse, une modification et une suppression, puis faire bloquer l’auteur d’un message cité par un membre : sa citation devient « Message indisponible ». Vérifier l’ouverture du menu au clavier et sa lecture par TalkBack.
  - **Tests automatisés**. API : `messageEditing.test.ts`, `groupChatRules.test.ts`, `groupChatService.test.ts`, `friendMessagesRoutes.test.ts`, `groupChatRoutes.test.ts`, `pgPrivateMessageRepo.integration.test.ts`, `pgGroupChatRepo.integration.test.ts` et `pgPrivacyRepo.integration.test.ts` sur PostGIS. Mobile : `ConversationThread.test.tsx`, `messageActions.test.ts`, `FriendConversation.test.tsx`, `GroupConversation.test.tsx`, `apiClient.messages.test.ts` et `groupChatsDto.test.ts`. Navigateur : `social.cy.ts` (API simulée) et `recette-groupes.cy.ts` (API réelle).
  - **Fait par : @AlexisPonceyValdemar** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

**Preuves locales**. Les builds, le lint, Prettier, les 520 tests frontend, les 310 tests API avec PostGIS et les 22 scénarios Cypress sous Chrome passent. Les scénarios sociaux vérifient les erreurs, le réessai, le profil détaillé, la notification à l’ouverture, les auteurs et le positionnement des bulles. Les nouveaux scénarios vérifient les retours à 320 et 1280 px, la cible tactile de 44 px, la conservation de la recherche et la reprise de la discussion après rechargement. Vitest vérifie l’activation du bouton Retour avec la touche Entrée. Un scénario Chrome précédent sur PostGIS avec deux comptes confirme la notification et son bouton, l’inversion des côtés selon la session, la persistance de la lecture après relance et les statistiques sportives du profil. Les contrôles sur l’API jetable valident l’envoi, le compteur après lecture et le refus pour un troisième compte. Le schéma vierge et le rejeu des migrations 012 et 013 sur le schéma des raids sont validés.

Recette sur l’instance IUT à valider après publication de la version. Travail local de @lMasshu avec Codex (GPT-6).

### Notifications push Android

- [x] **Tests ciblés sur PostgreSQL/PostGIS avec transport FCM simulé.** Ciblage message et défi collectif, préférence désactivée avant envoi, deux installations, dédoublonnage concurrent, changement de compte, ouverture refusée après retrait du suivi et annonce quotidienne unique avec reprise après abandon. Migration `028_android_push.sql` appliquée à une base jetable au schéma de `317c304` et rejouée sur le schéma neuf.
- [x] **Tests frontend simulés.** Permission refusée, changement de compte pendant la demande Android et deux touchers successifs pendant une résolution ; aucune demande Android sur le web.
- [x] **Formatage et `npm run check` sous Node 22.** Tests unitaires et builds réussis ; un avertissement ESLint préexistant dans `TrophyMedal.tsx`.
- [ ] **Recette navigateur complète.** `npm run check -- --recette` : 917 tests frontend, 524 tests API avec PostGIS et les deux builds réussis ; 34 scénarios Cypress réussis et un délai de chargement dépassé dans `ux-parcours.cy.ts` (« ne remplace pas une navigation effectuée pendant la transition »). Relance isolée de cette spec : 4 scénarios sur 4 réussis sous Chrome.
- [x] **APK debug compilé** après synchronisation Capacitor avec JDK 21 et SDK Android 36. Un premier APK sans configuration Firebase a servi à la recette locale ; un second APK, avec `google-services.json`, `VITE_API_BASE_URL=https://10.1.136.55` et sans `STRIDE_ANDROID_LOCAL_API`, contient bien l’URL IUT dans ses chunks `apiClient` (13,3 Mo).
- [ ] **Recette FCM sur Android physique à deux comptes.** Sur un Samsung Galaxy A23 5G (`SM-A236B`, Android 14), alerte système réelle confirmée par ADB et bonne conversation au toucher confirmée sur le téléphone. Avec l’option activée, l’alerte « Nouveau message de… » a été confirmée par ADB. L’activation de Messages a été vérifiée sur le WebView après ajout de `PATCH` aux méthodes CORS. Restent à recetter : conversation déjà ouverte, arrière-plan et retrait des récents, confidentialité sur écran verrouillé, permission refusée puis rétablie, déconnexion, défis du jour et défis collectifs.
- [ ] **Recette push IUT.** Configuration Compose vérifiée localement avec et sans FCM ; script de migration VM1 vérifié sur PostGIS jetable, y compris les migrations `028` et `029` et les droits de `stride_app`. La clé, l’accès HTTPS sortant depuis VM1 et la remise sur l’APK IUT n’ont pas été vérifiés sur la VM : l’APK IUT a été construit localement et son URL contrôlée, mais aucun test réseau IUT n’a pu être lancé, la VM et son runner GitHub étant inaccessibles depuis le poste.

**Fait par : @lMasshu** · **IA / modèles : GPT-6.2 Sol, puis DeepSeek V4.1 Flash Free (OpenCode)**. Voir le [guide Android](build-android.md#notifications-push-android-fcm).

### 6. Former une équipe et affronter une autre équipe

Livré sur `feature/equipes-duels` ([#150](https://github.com/lMasshu/strave-like-rpg/issues/150)), dans **Amis → Équipes** (`/amis?onglet=equipes`) : création d’équipe, invitations, rôle de capitaine, classement hebdomadaire et duels. Règles et routes : [« Équipes et duels »](api-reference.md#équipes-et-duels). Schéma : section 11 de `database/init.sql`, et `030_equipes_duels.sql` sur une base existante.

- [x] **Tests ciblés en mémoire (06/12/2026).** Sur la copie de travail non commitée, avant synchronisation avec `develop`. API : 121 tests réussis dans 10 fichiers (`npm run api:test -- team Team duel Duel distanceRanking profileVisibility socialService`, 16 tests PostGIS ignorés sans `TEST_DATABASE_URL`). Les tests HTTP couvrent le `404` d’un duel inconnu renvoyé à un tiers et le `403` réservé à un membre, les blocages entre équipes à la proposition et à l’acceptation, une seule équipe par joueur malgré des acceptations simultanées, le départ à effectifs confirmés égaux, la liste figée après le départ, les filtres du score, une sortie envoyée deux fois comptée une seule fois, l’égalité lue de la même façon par les deux équipes, le classement sans distance privée, l’absence de données GPS dans les réponses et le `429` non mis en cache. Mobile : 409 tests réussis dans 26 fichiers (composants d’équipe et de duel, `FriendSearch`, validateurs, `apiClient`, messages et écran des notifications, `FriendProfile`).
- [x] **Intégrations PostGIS (06/12/2026).** `pgTeamRepo` et `pgDuelRepo` : 16 tests réussis sur une base `postgis/postgis:16-3.4` jetable, initialisée par `init.sql` puis toutes les migrations dans l’ordre (`030_equipes_duels.sql` rejouée sans erreur sur le schéma neuf). Ils couvrent les acceptations simultanées (une seule appartenance, une seule entrée pour la dernière place), deux derniers départs simultanés (une seule fermeture), la succession du capitaine, le classement sans compte sanctionné, joueur bloqué ni distance privée, le sport programmé au lundi suivant 00:00 UTC, les filtres appliqués avant la limite, un seul duel ouvert par paire d’équipes, deux dernières confirmations simultanées (un seul départ), deux règlements simultanés (une seule clôture), la reprise d’un règlement interrompu avant le COMMIT, la lecture réservée aux membres actuels et aux participants figés, et les notifications d’équipe et de duel, sans auteur, une fois par événement.
- [ ] **Vérification complète.** Formatage, `npm run check -- --recette` avec `equipes.cy.ts` (API simulée) et job CI `recette-equipes.cy.ts` (API réelle), après synchronisation avec `develop` : pas encore exécutés.
- [ ] **Recette navigateur à deux équipes.** Un profil de navigateur par compte. A et B créent chacun une équipe ; C refuse une première invitation d’A puis accepte la suivante, D rejoint l’équipe de B. Vérifier le classement hebdomadaire des deux équipes, dont « Distance privée », sans rang, pour un membre au compte privé vu par un coéquipier qui n’est pas son ami réciproque. A transmet le rôle de capitaine à C, qui le lui rend. A propose un duel à deux contre deux et B l’accepte : le duel reste en préparation tant qu’un participant sélectionné n’a pas confirmé, puis démarre avec deux listes figées (un participant qui quitte son équipe continue de compter). Un compte E hors des deux équipes reçoit `404` « Duel introuvable. » sur `GET /api/duels/:id`.
- [ ] **Recette Android à deux comptes.** Sur téléphone, A et B capitaines de deux équipes. Les notifications d’invitation et de duel ouvrent **Amis → Équipes**. Dans un duel à un contre un, l’écran de confirmation annonce 7 jours de compétition puis 24 h de synchronisation, avec les dates en heure locale, et prévient que l’équipe adverse verra exactement la distance du joueur. Une sortie enregistrée hors ligne pendant la compétition ne change pas le score avant son envoi, puis augmente le total et la contribution individuelle une seule fois, même après relance de l’application. Après la fin de la synchronisation, 8 jours après le départ, les deux comptes voient le même résultat, ou « Égalité ».

**Fait par : @AlexisPonceyValdemar** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

### Récompenses de progression (#168)

Livré en quatre PR ([#168](https://github.com/lMasshu/strave-like-rpg/issues/168)) : cadres d’avatar (#181), bannière de profil (#182), palettes régionales (#183) et marqueur de la carte d’enregistrement. Tout se recalcule à la lecture depuis le niveau et les défis collectifs atteints ; on choisit dans **Paramètres › Apparence**, et **Profil › Récompenses** montre toute la collection. Règles et routes : [« Récompenses de progression »](api-reference.md#récompenses-de-progression-168). Schéma : `035_recompenses.sql` puis `036_recompenses_banniere.sql` sur une base existante ; palettes et marqueurs restent sur l’appareil, sans migration.

- [x] **Tests ciblés (09/12/2026).** API : catalogue (seuils, avancement, vocabulaire sportif), routes (`400` sur une clé `palette` ou `marker`, `409` sur une récompense verrouillée) et intégrations PostGIS de `pgRewardRepo` : notification une seule fois par récompense, contribution tardive comptée, anciens défis nationaux sans cycle, régions distinctes. Mobile : cadres, bannière, palettes (contraste de 4,5:1 sur toutes les surfaces des deux modes), marqueurs (liste comparée au catalogue de l’API, dessin redessiné sans perdre le cap), retour à Lime Frost et au marqueur par défaut pour un compte qui ne les a pas débloqués, y compris après un changement de compte pendant la vérification.
- [x] **Vérification complète (09/12/2026).** Formatage, lint, 1 469 tests frontend, 697 tests API avec PostGIS sur une base jetable, les deux builds et 46 scénarios Cypress avec API simulée. La suite frontend a été rejouée avec `--maxWorkers=8` (#129).
- [x] **Recette navigateur (09/12/2026).** Base jetable, comptes de test ayant atteint des défis nationaux, un événement avec et sans image, trois régions puis les treize. En mode clair et sombre à 390 px : profil et profil public, Apparence, Récompenses, accueil sous trois palettes régionales, et carte d’enregistrement (fond Mapbox réel) avec chaque marqueur, en pastille puis en flèche orientée.
- [ ] **Recette Android.** Sur téléphone, avec un compte qui a débloqué les marqueurs : la flèche suit le cap réel avec chacun d’eux, et un changement de marqueur pendant une sortie ne fait ni sauter ni disparaître la position. Une palette régionale reste lisible en clair et en sombre, barre d’état comprise. Après connexion d’un autre compte sur le même téléphone, l’application revient à Lime Frost et au marqueur par défaut.

**Fait par : @AlexisPonceyValdemar** · **IA / modèle : Claude Opus 5.5 (Claude Code)**.

### 7. Valider la version candidate

- [ ] **À faire — Exécuter la CI et la recette complète sur le même commit.**
  - **Dépendances** : environnement de recette disponible et parcours 2 à 6 prêts.
  - **Validation attendue** : chaîne CI pré-push de `AGENTS.md` sans erreur ni avertissement, intégration PostgreSQL exécutée avec une base de test, puis passage des six parcours sur le build candidat. Consigner le commit, la version du build, le téléphone utilisé et les résultats de chaque parcours. Corriger et retester tout échec bloquant avant diffusion.

## Modèle de tâche

### Fiabilité des validations backend

- [x] Séparer les tests sources des copies compilées dans `dist/`.
  - **État** : validé
  - **Priorité** : bloquant alpha pour la validation locale
  - **Validation attendue** : le build API réussit, aucun test n'est émis lors d'un build neuf et `npm run api:test` réussit même avec d'anciennes copies dans `dist/`.
  - **Résultat et preuves de validation** : `npm run api:build` réussi ; build neuf dans `/tmp/opencode/stride-api-build-check` sans fichier `*.test.js` ; `npm run api:test` : 156 tests réussis, 7 ignorés (intégration PostgreSQL), aucune suite de `dist/` exécutée. La première exécution après correction a rencontré un dépassement de 5 s sur `recording HTTP round-trip > accepts the documented mobile wire fixture` ; la relance sans modification a réussi.
  - **Fait par** : à renseigner — utilisateur GitHub non confirmé pour cette tâche
  - **IA / modèle utilisé** : OpenAI / GPT-6.1 Sol Fast
  - **Documentation** : règle de découverte ajoutée à `AGENTS.md`.

### Modèle à copier

- [ ] Intitulé de la tâche
  - **État** : à vérifier / à faire / en cours / validé
  - **Priorité** : bloquant alpha / secondaire
  - **Validation attendue** : à définir
  - **Résultat et preuves de validation** : à renseigner
  - **Fait par** : @nom_user_github — à renseigner
  - **IA / modèle utilisé** : à renseigner, ou `sans IA`
  - **Documentation** : `AGENTS.md` et cette checklist mis à jour à la clôture
# Recette des chevrons de quête

- [x] Vérifier la lisibilité et le sens des chevrons verts sur le tracé de quête. **Preuve :** rendu confirmé sur Samsung SM-A236B après installation de l’APK debug. **Fait par : @lMasshu** · **IA / modèle : GPT-6.2 Sol**.
