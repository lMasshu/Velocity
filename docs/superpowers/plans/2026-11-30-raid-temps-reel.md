# Combat de boss en temps réel — plan d’implémentation

> **Pour les agents :** utiliser `superpowers:executing-plans` en direct ou `superpowers:subagent-driven-development` si la délégation est choisie. Cocher les étapes après vérification.

**Objectif :** faire contribuer les sorties GPS enregistrées dans l’app à un combat partagé, y compris après une coupure réseau, et rendre le résultat consultable dans Défis.

**Architecture :** l’enregistrement alimente une file IndexedDB indépendante de la sauvegarde de la sortie. Fastify reçoit des lots ordonnés, PostgreSQL/PostGIS attribue et confirme les dégâts dans une transaction, et un flux SSE signale les événements marquants après validation.

**Stack :** TypeScript, Fastify/Zod, PostgreSQL/PostGIS, Ionic React, Capacitor, Mapbox, IndexedDB, Vitest.

**Conception :** [Combat de boss en temps réel](../specs/2026-11-30-raid-temps-reel-design.md).

## Contraintes communes

- Envoi et rafraîchissement environ toutes les **5 secondes** ; SSE pour les événements confirmés, avec rafraîchissement de secours.
- Course, Vélo et Natation en eau libre ; aucun import de montre. Conserver les types et sorties historiques existants.
- Une portion en mouvement et hors pause compte pour le boss actif admissible dont le centre est le plus proche. Seuls les mètres à l’intérieur de la zone comptent.
- Premiers boss : **Géant Skelette**, cercle de **10 km** autour de Cuignière (60130), et **Tasty Crousty**, zone délimitée par les frontières de la France métropolitaine, Corse comprise. Son épicentre provisoire de recette est à 2,2137° E et 46,6034° N.
- L’endurance est cumulée par enregistrement et par boss ; seules les nouvelles secondes profitent du palier atteint. Le D+ bonifie ; le D− réduit légèrement la portion de descente ; dénivelé neutre en natation.
- Jusqu’à **7 jours après la fin**, un effort antérieur à la fin peut être confirmé dans le bilan personnel sans changer les PV ou le résultat. Une sortie supprimée ne retire pas les dégâts confirmés.
- Le client estime ; le serveur confirme. Aucun calcul à partir d’un total de dégâts transmis par le client.

## Points sensibles à vérifier

| Cas | Résultat attendu | Étape |
| --- | --- | --- |
| Le lot a été validé mais sa réponse est perdue | Le même accusé est renvoyé, sans double crédit | 3 |
| Un segment traverse un bord, une frontière entre boss ou l’heure de fin | Seule la fraction admissible est créditée, une fois | 2–3 |
| Deux joueurs assènent presque simultanément le coup final | PV ≥ 0, une seule victoire, distinction dégâts globaux et bilan personnel | 3 |
| Une pause, une fermeture ou un changement de compte interrompt l’envoi | Aucun segment ne relie deux intervalles séparés ; la file ne fuit pas vers l’autre compte | 4 |
| La victoire arrive par SSE pendant un rafraîchissement | Une réponse plus ancienne ne restaure ni les PV ni la cible précédents | 5 |

## 1. Stockage et contrats du raid

**Fichiers :** modifier `database/init.sql`, créer `database/migrations/008_live_raids.sql`, `apps/api/src/core/ports/raidRepository.ts` et `apps/api/src/infrastructure/repositories/postgres/pgRaidRepository.integration.test.ts`. Vérifier le prochain numéro de migration sur `develop` avant de créer le fichier.

- [ ] Ajouter des tests PostGIS pour un schéma neuf et une migration avec raids/activités existants. Vérifier qu’un enregistrement de raid peut contribuer sans ligne `activities` et qu’une suppression d’activité laisse son bilan intact.
- [ ] Exécuter `npm run api:test -- pgRaidRepository.integration` avec `TEST_DATABASE_URL` sur une base dédiée ; constater l’échec attendu avant migration.
- [ ] Ajouter l’heure d’ouverture et l’heure de fin effective aux raids, avec reprise explicite des valeurs existantes. Conserver `location` comme épicentre de départage ; prendre en charge les zones circulaires existantes et une emprise `MultiPolygon` pour les zones territoriales. Conserver l’historique de `raid_damage_events` : son lien obligatoire à `activities` et son unicité par course ne correspondent pas aux lots en direct. Ajouter des tables dédiées aux enregistrements de raid, aux reçus de lots et aux contributions, avec clés `(player_id, recording_id, sequence)` pour les lots et une contribution par lot et boss. Le bilan agrège les contributions sans dépendre de l’activité sauvegardée.
- [ ] Définir `RaidSport = 'run' | 'bike' | 'swim'`, `RaidBatch { recordingId, sport, sequence, samples }` et `RaidBatchReceipt { recordingId, sequence, targetRaidId, contributions }` dans le port. Chaque relevé porte l’horodatage UTC, les coordonnées, la précision, l’altitude facultative et un identifiant de période continue. Chaque contribution distingue `confirmedDamage` et `appliedDamage` et indique si le raid était terminé à la confirmation.
- [ ] Rejouer la migration et vérifier la création d’une base vide ; relancer les tests avec PostGIS, sans tests sautés sur cette suite.

## 2. Portions éligibles et barème

**Fichiers :** créer `apps/api/src/core/services/raidDamage.ts`, `raidDamage.test.ts` dans le même dossier et `apps/api/src/infrastructure/repositories/postgres/pgRaidSegments.ts`.

- [ ] Tester `scoreRaidPortion({ sport, distanceM, durationS, elevationDeltaM, priorMovingS, profile })` : 30 s à 20 km/h donnent six fois le bonus vitesse de 5 s ; les secondes franchissant un palier sont réparties entre les deux taux ; la natation ignore l’altitude ; une descente ne réduit que sa portion. Tester aussi les portions hors zone, les chevauchements et l’égalité de distance.
- [ ] Exécuter `npm run api:test -- raidDamage` et constater les échecs attendus.
- [ ] Implémenter le calcul pur. Garder les fractions entre lots pour que le résultat ne dépende pas de leur découpage ; arrondir au moment de créditer des PV entiers. Valider les horodatages croissants, la précision, les vitesses plausibles propres au sport et les interruptions ; ne jamais interpoler une pause, un long trou GPS ou un changement de période continue. Découper les segments aux frontières géographiques et temporelles, y compris le changement du centre admissible le plus proche. Utiliser l’UUID du raid comme départage stable en cas d’égalité.
- [ ] Calibrer et documenter un premier barème de recette : vitesse de référence et limites par sport, paliers et plafond d’endurance, sensibilité du boss, seuil de précision, durée maximale entre deux points et plafond de réduction en descente. Faire valider les valeurs de jeu avant de les figer ; la réduction de **5 %** est un point de départ, pas un arbitrage déjà validé.
- [ ] Relancer la suite de calcul et les cas géographiques avec `TEST_DATABASE_URL`. Vérifier aussi qu’un segment entièrement hors zone donne zéro et qu’un segment entrant ne crédite que sa fraction intérieure.

## 3. Confirmation atomique et API

**Fichiers :** créer `apps/api/src/core/services/raidService.ts`, `apps/api/src/infrastructure/repositories/postgres/pgRaidRepository.ts` et `apps/api/src/infrastructure/http/raids.test.ts` ; raccorder dans `apps/api/src/infrastructure/http/app.ts` et `apps/api/src/index.ts`.

- [ ] Tester `POST /api/raids/batches` avec deux comptes, réponse perdue suivie d’un renvoi identique, même séquence avec contenu différent, lot hors ordre et deux transactions concurrentes. Tester l’effort avant victoire et avant expiration, la limite exacte de sept jours, l’absence de raid et le refus d’un import sur le chemin de synchronisation des activités.
- [ ] Exécuter `npm run api:test -- raid` avec PostGIS ; constater l’absence des routes et du traitement avant implémentation.
- [ ] Implémenter `RaidService.confirmBatch(playerId, batch): Promise<RaidBatchReceipt>` : valider le lot via Zod, lier l’enregistrement au compte authentifié et à un sport immuable, traiter les lots dans l’ordre, rejouer le reçu durable pour un renvoi identique et refuser un renvoi modifié. Conserver le dernier point validé pour raccorder deux lots contigus sans compter deux fois le point de jonction.
- [ ] Verrouiller l’enregistrement puis les raids concernés dans un ordre stable. Dans la même transaction, calculer et écrire les contributions, borner la baisse de PV aux PV restants, fixer une seule fois la victoire et stocker le reçu. Utiliser les bornes historiques du raid pour le bilan tardif ; ne pas réaffecter rétrospectivement un segment déjà traité. Tester un lot qui franchit l’heure réelle de fin et une transaction annulée suivie d’un réessai.
- [ ] Ajouter `GET /api/raids?view=active|recent` et `GET /api/raids/:raidId` : état, géométrie de zone, profil, échéances, version d’état et bilan du compte authentifié. Préparer Géant Skelette et Tasty Crousty dans `database/seed.sql`, avec les coordonnées vérifiées de Cuignière et des limites nationales de source documentée. Tester une portion dans le chevauchement, une portion française hors du cercle de Cuignière et une portion de l’autre côté d’une frontière.
- [ ] Relancer les tests HTTP et les tests d’intégration ; vérifier que `POST /api/activities` continue de sauvegarder/importer normalement sans déclencher de dégâts.

## 4. Enregistrement mobile et synchronisation

**Fichiers :** modifier `mobile-ionic/src/hooks/useActiveWorkout.ts` et `mobile-ionic/src/pages/Map.tsx` ; créer `mobile-ionic/src/services/raidOutbox.ts`, `raidOutbox.test.ts` et `raidApi.ts` dans le même dossier. Réutiliser les patterns de `workoutOutbox.ts`, sans coupler les deux files.

- [ ] Tester `enqueueRaidBatch(playerId, batch)` et `flushRaidBatches(playerId)` : isolation des comptes, lecture dans l’ordre après relance, réponse perdue, fermeture avec un dernier lot incomplet, changement de période à la pause et conservation des preuves après suppression de la sortie.
- [ ] Exécuter `npm --prefix mobile-ionic run test.unit -- --run src/services/raidOutbox.test.ts` avant implémentation.
- [ ] Ajouter le choix Course/Vélo/Natation à l’entrée normale d’enregistrement. Propager `swim` aux unions, schémas et contraintes de sauvegarde ainsi qu’aux libellés d’historique et statistiques concernés ; couvrir un aller-retour API de natation. Brancher la collecte sur les points effectivement enregistrés par `useActiveWorkout`, sans second suivi GPS.
- [ ] Persister les relevés au fil de l’enregistrement ; envoyer les lots toutes les cinq secondes en ligne, vider le dernier lot à l’arrêt et reprendre au démarrage, au retour au premier plan ou au retour réseau. Consommer la séquence avec un reçu explicite pour un lot bien formé dont l’effort est définitivement refusé ; en cas d’erreur de protocole irrécupérable, isoler cet enregistrement sans bloquer les autres. Une panne laisse les preuves rejouables. Sans raid en cache, collecter quand même et laisser le serveur décider.
- [ ] Relancer la suite ciblée, les tests du suivi et les tests API d’enregistrement.

## 5. Carte, fiche du boss et événements en direct

**Fichiers :** modifier `mobile-ionic/src/pages/Map.tsx`, `Defis.tsx` et `mobile-ionic/src/components/RaidBossBanner.tsx` ; créer `mobile-ionic/src/hooks/useRaidFeed.ts`, `useRaidFeed.test.ts`, et `apps/api/src/infrastructure/http/raidEvents.ts`.

- [ ] Tester l’affichage d’un raid actif, l’état vide, la cible et son changement, les Raids récents, l’estimation hors ligne et son remplacement par le confirmé. Tester la notification de contribution au bilan après la fin et le rejet d’une réponse plus ancienne que le dernier état reçu.
- [ ] Exécuter `npm --prefix mobile-ionic run test.unit -- --run useRaidFeed RaidBossBanner Defis` ; constater les échecs des nouveaux cas.
- [ ] Implémenter `GET /api/raids/events` en SSE authentifié via `fetch`, en réutilisant les conventions de streaming du coach. Publier la victoire après le commit, puis actualiser la cible sur la carte ; renvoyer la cible autoritative dans le reçu de lot quand elle change. Ne pas diffuser les bilans privés. Rafraîchir à la connexion et environ toutes les cinq secondes, y compris si le flux est indisponible ; comparer les versions avant d’appliquer un état.
- [ ] Remplacer l’aperçu de démonstration dans Défis par les boss actifs et les Raids récents. Utiliser l’échéance comme borne de fin exacte pour un raid non vaincu, même si son statut n’a pas encore été matérialisé en base. Rendre les contours de zone sur la carte. Hors ligne, estimer à partir des profils de raid mis en cache et des portions non confirmées, garder les PV confirmés, et afficher « Vérification à la reconnexion » sans données de raid. Rejouer les notifications tardives une seule fois à partir des reçus confirmés.
- [ ] Relancer les tests ciblés frontend et HTTP, dont une déconnexion SSE suivie d’une victoire détectée au rafraîchissement.

## 6. Recette et clôture

- [ ] Sur PostGIS, exécuter les tests d’intégration avec une base neuve et une base migrée ; consigner le commit, les migrations et les suites réellement exécutées.
- [ ] Sur Android avec deux comptes, relever les PV avant/après un double effort, vérifier la contribution avant sauvegarde puis après suppression, sortir/rentrer dans une zone et changer de boss dans le chevauchement. Recetter les trois sports avec GPS réel, dont natation en eau libre, ainsi que l’état sans raid.
- [ ] Tester le mode avion avant le départ et pendant une sortie, avec et sans raid en cache, puis la reconnexion avant et après la fin. Vérifier le message de bilan après victoire ou expiration. Tester l’échéance de sept jours avec une horloge contrôlée côté API.
- [ ] Exécuter la chaîne pré-push prescrite par `AGENTS.md` avant chaque commit, séparer les commits par livrable et utiliser le modèle de PR du dépôt. À la clôture, mettre à jour `AGENTS.md` et `docs/ALPHA_CHECKLIST.md` ensemble, avec preuves réelles et attribution vérifiée ; laisser ouverts les éléments non recettés.
