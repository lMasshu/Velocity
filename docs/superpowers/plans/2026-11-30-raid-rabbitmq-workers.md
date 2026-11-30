# Raids en direct avec RabbitMQ et workers — plan d’implémentation

> **Pour les agents :** exécuter ce plan avec `superpowers:executing-plans` ou `superpowers:subagent-driven-development`. Valider et commiter chaque livrable séparément.

**Objectif :** déplacer le calcul des dégâts en direct vers un worker RabbitMQ sans perdre de relevés ni compter deux fois un effort.

**Architecture proposée :** l’API accepte le lot dans PostgreSQL avec un statut `pending`. Un relais publie son identifiant sur RabbitMQ, puis un worker calcule et confirme les dégâts dans PostgreSQL. Après le commit, un signal PostgreSQL réveille les flux SSE ; le mobile peut toujours retrouver le reçu par HTTP.

**Stack :** Fastify, TypeScript, PostgreSQL/PostGIS, RabbitMQ 4, `amqplib`, Ionic React, SSE.

**Références :** [conception du raid en direct](../specs/2026-11-30-raid-temps-reel-design.md), [architecture historique](../../architecture.md), [Compose VM1](../../../infrastructure/deploy/vm1/compose.yml).

## Décision proposée

- **Retenu : mettre en file les lots GPS en direct.** Le worker intervient pendant la sortie. Le mobile continue à envoyer toutes les 5 secondes et distingue l’acceptation du lot de la confirmation des dégâts.
- **Alternative : publier `activity.completed` après sauvegarde**, comme dans l’architecture initiale. Ce chemin ne satisfait ni les dégâts en direct ni la conservation des dégâts quand la sortie est supprimée.
- **Alternative : confirmer les dégâts dans l’API et n’utiliser RabbitMQ que pour les notifications.** Cela conserve le contrat HTTP actuel mais ne décharge pas l’API du calcul.

## Contraintes

- PostgreSQL reste la source de vérité des lots, des reçus et des PV. RabbitMQ transporte des identifiants de lots, sans coordonnées GPS. Redis ne participe pas au calcul.
- Conserver la cadence mobile d’environ **5 secondes**, le départage des zones, les règles par sport, l’endurance par sortie et par boss, et le délai hors ligne de **7 jours**. Une panne du broker ou des workers ne doit pas faire perdre un lot accepté.
- Livraison RabbitMQ **au moins une fois**. La clé existante `(player_id, recording_id, sequence)` garantit l’effet unique en base. Ne jamais traiter `n+1` avant `n`, même avec plusieurs workers ou après un redémarrage.
- Horodater la réception en base. Le délai de sept jours s’évalue à cette réception ; la classification des dégâts comme globaux ou personnels dépend de l’état du raid verrouillé au traitement. Un raid déjà clos ne change jamais de résultat.
- Ne pas forcer une nouvelle version de l’APK : l’ancien contrat synchrone reste disponible. En mode worker, la route historique attend un temps borné le reçu du même lot ; à défaut elle répond `503`, et l’ancien APK renvoie le même lot selon sa politique de réessai.

## Points à vérifier en revue

| Incident | Résultat attendu | Étape |
| --- | --- | --- |
| API arrêtée après l’écriture en base, avant la publication | Le relais reprend le lot après redémarrage. | 1–2 |
| Relais arrêté après confirmation du broker, avant marquage en base | Une republication ne double jamais les dégâts. | 2–3 |
| Deux workers reçoivent `n+1` et `n` dans le désordre | Seul `n` débloque `n+1` ; pas de boucle de remise en file immédiate. | 3 |
| Worker arrêté après commit, avant `ack` | La relivraison retrouve le reçu identique ; aucun nouveau dégât. | 3 |
| Reçu perdu, SSE coupé ou compte changé pendant l’attente | Le bon compte récupère le reçu par HTTP ; aucune fuite ni retour à un ancien état. | 4 |

## 1. Stocker les lots acceptés avant de répondre

**Fichiers :** ajouter la prochaine migration dans `database/migrations/` et l’équivalent dans `database/init.sql` ; ajouter les opérations de réception dans `apps/api/src/infrastructure/repositories/postgres/pgRaidInbox.ts` ; étendre `apps/api/src/infrastructure/http/app.ts`.

- [ ] Écrire les tests HTTP/PostGIS : `202` prouve que le lot est durable et que les PV n’ont pas encore changé ; la même clé et le même contenu donnent le même `batchId` ; un contenu différent donne `409` ; un autre compte reçoit `404` sur le reçu.
- [ ] Implémenter `POST /api/raids/batches/async → 202 { batchId, status: "pending" | "confirmed" }` et `GET /api/raids/batches/:batchId → { status: "pending" | "confirmed" | "rejected", receipt?, reason? }`. Réutiliser le schéma Zod actuel et l’empreinte canonique. Stocker les relevés avec `received_at` dans la table de réception et ajouter une ligne de publication dans **la même transaction**.
- [ ] Conserver les reçus existants de `raid_batches` comme historique d’idempotence : si un lot avait déjà été traité avant la migration, exposer son reçu sans le rejouer. Tester la migration sur une base avec un enregistrement déjà commencé.

## 2. Brancher RabbitMQ et le relais de publication

**Fichiers :** créer `apps/workers/package.json`, `apps/workers/src/index.ts` et `apps/workers/src/raidPublisher.ts` ; adapter le Dockerfile Node partagé si nécessaire, `infrastructure/docker-compose.yml`, `infrastructure/deploy/vm1/compose.yml` et les commandes npm racine.

- [ ] Déclarer la file durable `raid.batches.v1`. Le relais publie `{ batchId }` en message persistant sur un canal avec confirmations du broker et contrôle le routage. Ne marquer une publication comme envoyée qu’après confirmation. Un bail limité en base permet de reprendre une ligne si le relais disparaît.
- [ ] Tester avec un vrai RabbitMQ : arrêter le broker après acceptation d’un lot, vérifier qu’il reste en attente, redémarrer et constater sa publication. Simuler une rupture après confirmation et vérifier la republication possible.
- [ ] Raccorder les services local et VM1 au Compose existant, avec reconnexion et contrôle de santé. Éviter d’activer le service WebSocket historique : SSE suffit pour ce flux.

## 3. Confirmer les dégâts dans le worker

**Fichiers :** créer `apps/workers/src/raidConsumer.ts` ; réutiliser `pgLiveRaids.ts`, `pgRaidSegments.ts`, `raidTarget.ts` et `raidDamage.ts`. Partager la transaction de confirmation entre API et worker via un module compilable par les deux, sans recopier les règles.

- [ ] Écrire les tests d’intégration : deux workers traitent la même livraison, reçoivent les séquences inversées et attaquent un boss presque vaincu. Vérifier un seul reçu par lot, un seul passage à zéro et aucune application des dégâts d’un lot déjà confirmé. Tester la panne après commit avant `ack`.
- [ ] Le worker charge le lot par `batchId`, verrouille son enregistrement, puis les raids concernés dans un ordre stable. Dans la même transaction, écrire contribution, PV et reçu, incrémenter la version d’état du raid et effacer le contenu GPS du lot traité. `ack` après commit ; un lot déjà confirmé ressort avec son reçu et est acquitté sans nouvel effet.
- [ ] Mettre les séquences prématurées et les échecs transitoires en attente en base avec une date de reprise et un délai croissant, puis acquitter la livraison. Après épuisement des tentatives techniques, garder le lot et son erreur visibles avec une reprise manuelle. Un lot invalide terminal produit un reçu de rejet et débloque la suite quand la séquence est connue.

## 4. Raccorder l’APK aux reçus et au flux SSE

**Fichiers :** modifier `apps/api/src/infrastructure/http/app.ts`, `mobile-ionic/src/services/apiClient.ts`, `mobile-ionic/src/services/workoutOutbox.ts` et `mobile-ionic/src/hooks/useRaidFeed.ts`.

- [ ] Le mobile garde en IndexedDB la clé du lot accepté jusqu’au reçu terminal. Sur `202`, afficher « En attente de validation » ; au reçu, afficher les dégâts confirmés et conserver les notifications de contribution tardive. Après relance, demander le reçu à l’API ; si elle l’ignore, renvoyer le lot original. Fiabiliser aussi le curseur de capture : en cas d’échec d’écriture locale, les relevés doivent rester rejouables.
- [ ] Utiliser `LISTEN/NOTIFY` PostgreSQL après commit pour signaler à toutes les instances API qu’un état est à rafraîchir. Le signal ne contient ni GPS ni bilan privé. Les lectures HTTP et les reçus restent autoritatifs ; le mobile rejette les états dont la version est inférieure à celle déjà affichée.
- [ ] Tester : worker en panne puis retour, SSE coupé, réponse HTTP ancienne après un événement, relance après `202`, erreur IndexedDB retriée, changement de compte et ancien APK.

## 5. Basculer et recetter

- [ ] Déployer d’abord la migration et démarrer un worker en environnement de recette. Activer le traitement asynchrone après test de bout en bout ; éviter deux chemins de confirmation pour un même lot.
- [ ] Tester deux comptes Android sur Géant Skelette et Tasty Crousty. Mesurer le délai entre arrivée du lot et confirmation avec le broker et le worker actifs ; vérifier l’affichage en attente et le rattrapage après arrêt séparé de chaque service.
- [ ] Répéter la recette hors ligne pendant et après un raid, puis vérifier le retour arrière : couper l’acceptation asynchrone, drainer les lots déjà acceptés et seulement ensuite rétablir le chemin synchrone. Si le worker ne peut pas repartir, conserver les lots en base et rétablir le service avant de retirer la file.
- [ ] Exécuter toute la CI, avec tests RabbitMQ/PostGIS réellement lancés. Mettre à jour `AGENTS.md`, `docs/architecture.md`, `docs/api-reference.md`, `docs/deploiement.md` et `docs/ALPHA_CHECKLIST.md` avec les chemins réels, les commandes et les preuves.
