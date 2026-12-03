# Raids nationaux et régionaux Implementation Plan

> **For agentic workers:** utiliser `executing-plans` ou `subagent-driven-development`. Les étapes sont suivies par cases à cocher.

**Objectif :** faire coexister le raid national mensuel et les raids régionaux hebdomadaires, avec double crédit et bonus indépendants.

**Architecture :** séparer la configuration récurrente des instances de raid. Conserver le traitement des lots et des reçus dans la transaction existante ; utiliser la même transaction pour la victoire et son crédit d’XP.

**Stack :** TypeScript, PostgreSQL/PostGIS, Fastify, Ionic/React, Vitest.

**Spec :** [Raids nationaux et régionaux — V1](../specs/2026-12-03-raids-national-regional-design.md).

## Contraintes

- Calendrier `Europe/Paris`, régional le lundi à 00 h, national le premier du mois à 00 h ; réception tardive limitée à 24 h après la clôture.
- Un seul calcul des dégâts, 100 % par niveau de raid, au plus une cible régionale par portion. Crédit XP automatique et unique par joueur et instance vaincue.
- Conserver la compatibilité des anciens raids et reçus. Schéma dans `database/init.sql` et dans une migration ascendante ; tester sur une base jetable.

## 1. Créer et clôturer les cycles

- [ ] Ajouter les tests du calendrier dans `apps/api/src/core/services/raidCycle.test.ts` : lundi et premier du mois à minuit à Paris, changement d’heure, passage décembre–janvier, renouvellements simultanés.
- [ ] Ajouter un test PostGIS : deux ouvertures concurrentes créent une seule instance par configuration et début ; changer les PV/XP dans la configuration ne modifie pas une instance ouverte. Vérifier la validité des 13 polygones et leur couverture nationale (Corse incluse).
- [ ] Ajouter le calcul des bornes dans `raidCycle.ts`, les configurations de boss et leur clé de cycle unique dans le schéma et la migration, puis une réconciliation idempotente au démarrage et en cours de service. Réutiliser la source administrative du seed national pour les régions. En cas d’arrêt, créer les cycles nécessaires à la fenêtre de réception sans réécrire l’historique.
- [ ] Distinguer une instance ouverte, vaincue, en attente de résultat ou expirée ; pendant le délai, ouvrir le nouveau cycle sans attendre la finalisation de l’ancien. Calibrer et documenter les valeurs de départ à partir du barème XP et des agrégats de dégâts disponibles.
- [ ] Exécuter `npm run api:test -- raidCycle` et les intégrations PostGIS correspondantes.

## 2. Attribuer et récompenser les contributions

- [ ] Étendre `raidTarget.test.ts` et les tests PostGIS du raid : 60 dégâts en Bretagne + 40 en Normandie donnent 60 et 40 aux régions, 100 au national. Couvrir un point de frontière, un segment franchissant minuit et une portion hors métropole.
- [ ] Dans `pgRaidSegments.ts` et `raidTarget.ts`, découper aux limites de zone et aux bornes de cycle ; départager les régions par la règle existante. Dans `pgLiveRaids.ts`, utiliser un profil commun et un seul calcul pour les nouveaux cycles, puis répartir le résultat sans compter deux fois la progression d’endurance. Garder le score et le départage actuels pour les raids historiques.
- [ ] Tester l’arrivée tardive : une portion du dimanche reçue le lundi avant l’échéance de grâce ne touche que son ancien cycle régional ; à l’échéance ou après, elle ne le touche plus. Utiliser l’heure enregistrée de la portion et l’heure de réception durable du lot, pas l’heure de traitement du worker.
- [ ] Tester la victoire concurrente et le rejeu : chaque contributeur est payé une fois, y compris un joueur dont la portion valide arrive après la victoire ; un lot rejoué ne recrédite ni dégâts ni XP ; un raid expiré sans victoire ne paie rien.
- [ ] Dans `pgLiveRaids.ts`, traiter les dégâts, les contributions, les reçus de récompense uniques (joueur + instance) et le crédit XP dans une seule transaction. Réutiliser la mise à jour cohérente de l’XP et du niveau. Conserver les dégâts confirmés d’une portion éligible même lorsque les PV sont déjà à zéro ; ne pas appliquer de dégâts supplémentaires après la victoire.
- [ ] Exécuter `npm run api:test -- raidTarget` et les intégrations PostGIS du traitement direct et de la file.

## 3. Afficher les deux raids dans Défis

- [ ] Étendre `Defis.test.tsx` : affichage simultané des deux raids, changement de région sans effet sur l’attribution GPS, boss vaincu encore visible, résultat en attente puis temps écoulé. Vérifier l’affichage quand la position est indisponible.
- [ ] Étendre `GET /api/raids` et ses types frontend avec portée, région, échéance et état de cycle. Garder les champs existants ; ne pas charger les polygones pour l’affichage des cartes de Défis.
- [ ] Dans `Defis.tsx`, afficher le Dragon illustré et la carte régionale, avec région détectée par la zone existante ou choix manuel, compte à rebours et historique par instance. Présenter les deux contributions à partir des reçus, indépendamment de la région consultée.
- [ ] Exécuter les tests `Defis`, `RaidBossBanner` et `useRaidFeed`, puis `npm run check -- --recette` sur une base jetable.

## Points de revue

- Passage à l’heure d’été ou d’hiver et double ouverture mensuelle/hebdomadaire : tâche 1.
- Redémarrage ou instances de service concurrentes : tâche 1.
- Segment frontalier ou à cheval sur deux cycles : tâche 2.
- Lot reçu à temps mais traité après la grâce, rejeu ou arrivée après la victoire : tâche 2.
- Choix manuel sans géolocalisation et compatibilité des anciens raids : tâche 3.
