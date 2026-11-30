# Recette Android — raids via RabbitMQ

## Préparation locale

1. Démarrer PostgreSQL et RabbitMQ avec `docker compose -f infrastructure/docker-compose.yml up -d --wait postgres rabbitmq`.
2. Sur une base de recette existante, appliquer les migrations jusqu’à `011_raid_queue.sql`. Vérifier que les deux boss sont actifs ; sur une base neuve de recette, le Compose charge `database/seed.sql`.
3. Compiler avec `npm run api:build`, puis démarrer l’API avec `RAID_WORKER_ENABLED=true`, `DATABASE_URL`, `JWT_SECRET`, `HOST=0.0.0.0` et `PORT=3001`. Démarrer le worker avec `docker compose -f infrastructure/docker-compose.yml up -d raid-worker` ou `npm --prefix apps/api run worker:raid` avec `DATABASE_URL` et `AMQP_URL`.
4. Compiler l’APK debug comme dans le [guide Android](build-android.md), avec `VITE_API_BASE_URL=http://<IP-Wi-Fi-du-PC>:3001` pour le build web et `STRIDE_ANDROID_LOCAL_API=1` pour `cap sync android`. Le Samsung et le PC doivent être sur le même Wi-Fi. L’API du port 3001 peut nécessiter une nouvelle connexion dans l’app.

## Vérifier depuis le Samsung

| Essai | Manipulation | Résultat attendu |
| --- | --- | --- |
| Direct | Ouvrir **Défis**, relever les PV, démarrer **Enregistrer → Course** et marcher ou courir en zone après acquisition GPS. | Géant Skelette près de Cuignières, Tasty Crousty ailleurs en métropole ; les dégâts apparaissent pendant la sortie et les PV baissent. |
| Worker arrêté | Arrêter `raid-worker` et continuer à enregistrer, Wi-Fi actif. | « Contribution en attente de validation », sans baisse fictive des PV. Relancer le worker : les dégâts deviennent confirmés, une seule fois. |
| Broker arrêté | Arrêter uniquement `rabbitmq`, continuer la sortie, puis le redémarrer. | Même reprise, sans redémarrer l’API ni recommencer la sortie. |
| Téléphone hors ligne | Activer le mode avion, continuer l’effort puis retrouver le Wi-Fi. | Estimation si le raid est en cache ; confirmation après reconnexion. |
| Effort concurrent | Ouvrir Défis sur un second compte pendant la sortie. | PV globaux identiques après rafraîchissement ; chaque compte voit son propre bilan. |
| Suppression | Arrêter puis supprimer la sortie. | Le raid conserve les dégâts déjà confirmés. |

Le suivi du broker se fait avec `docker compose -f infrastructure/docker-compose.yml exec -T rabbitmq rabbitmqctl list_queues name consumers messages`. PostgreSQL conserve les lots confirmés sans le contenu du message GPS. Consigner la version de l’APK, le téléphone, les deux comptes, les PV avant/après et les résultats dans la checklist alpha.
