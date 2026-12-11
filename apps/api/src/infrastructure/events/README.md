# Événements de l'API

## `activity.completed` : publieur en mémoire

Quand une activité est validée et enregistrée, l'API publie l'événement `activity.completed`
via `inMemoryEventPublisher.ts`. Il n'est envoyé ni à RabbitMQ ni à Redis, et aucun
consommateur ne l'écoute aujourd'hui : c'est un point d'extension.

Exemple de charge utile :

```json
{
  "activityId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "playerId": "8d1f2c3a-5b6e-4f70-9a81-b2c3d4e5f607",
  "activityType": "run",
  "distanceMeters": 5200,
  "durationSeconds": 1820,
  "elevationGainMeters": 45,
  "xpEarned": 610,
  "newLevel": 2,
  "timestamp": "2026-11-07T10:35:00.000Z"
}
```

## Défis collectifs : seul usage réel de RabbitMQ

Les lots GPS des défis collectifs passent par une file durable écrite dans PostgreSQL
(`raid_jobs`, `PgRaidQueue`), relayée vers la file RabbitMQ `raid.batches.v1`
(`RAID_QUEUE_NAME`) et consommée par `src/raidWorker.mts` (`npm run worker:raid`).
Le worker applique les dégâts dans une transaction PostgreSQL, puis `NOTIFY raid_changed`
déclenche la diffusion en direct par SSE (`GET /api/raids/events`).
Voir `docs/architecture.md`.

## Messagerie en temps réel : bus en mémoire

Après chaque écriture validée de la messagerie (1 à 1 et groupes), `MessageSignals`
(`core/services/messageSignals.ts`) publie des signaux sans texte (`conversation`, `group`,
`groups`, `typing`) sur `InMemoryMessageEventBus` (`inMemoryMessageEventBus.ts`), qui les
remet aux flux SSE ouverts (`GET /api/messages/events`, `messageEventsRoutes.ts`). Seule
l'API écrit les messages : le bus vit en mémoire du processus. Avec plusieurs instances, il
faudrait passer par `LISTEN/NOTIFY`, comme `raid_changed`. Contrat dans
`docs/api-reference.md`, « Messagerie en temps réel ».
