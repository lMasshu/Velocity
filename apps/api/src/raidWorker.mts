import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import amqp from 'amqplib';
import pg from 'pg';
import { z } from 'zod';
import { PgLiveRaids } from './infrastructure/repositories/postgres/pgLiveRaids.js';
import { PgRaidQueue } from './infrastructure/repositories/postgres/pgRaidQueue.js';
import { tolerateIdleClientErrors } from './infrastructure/repositories/postgres/poolErrors.js';

const queueName = process.env.RAID_QUEUE_NAME || 'raid.batches.v1';
const url = process.env.AMQP_URL;
if (!url || !process.env.DATABASE_URL) throw new Error('AMQP_URL et DATABASE_URL sont nécessaires au worker');
const pool = tolerateIdleClientErrors(new pg.Pool({ connectionString: process.env.DATABASE_URL }), 'worker des raids');
const jobs = new PgRaidQueue(pool);
const raids = new PgLiveRaids(pool);
let running = true;
process.on('SIGTERM', () => { running = false; });
process.on('SIGINT', () => { running = false; });

while (running) {
  try {
    const connection = await amqp.connect(url);
    let connected = true;
    connection.on('error', (error) => console.error('RabbitMQ :', error.message));
    connection.on('close', () => { connected = false; });
    try {
      const channel = await connection.createConfirmChannel();
      channel.on('error', (error) => console.error('Canal du raid :', error.message));
      channel.on('close', () => { connected = false; });
      await channel.assertQueue(queueName, { durable: true });
      await channel.prefetch(4);
      const consume = await channel.consume(queueName, (message) => {
        if (!message) return;
        const id = z.string().uuid().safeParse(message.content.toString('utf8'));
        if (!id.success) {
          channel.reject(message, false);
          return;
        }
        void jobs.process(id.data, raids.confirm.bind(raids))
          .catch(async (error: unknown) => {
            console.error('Lot de raid à reprendre :', id.data, error instanceof Error ? error.message : error);
            await jobs.retry(id.data, error);
          })
          .finally(() => { if (connected) channel.ack(message); })
          .catch(() => undefined);
      });
      console.log('Worker raid : file RabbitMQ connectée');
      // Prévient Cypress que la file est consommée avant d'envoyer un lot.
      process.send?.({ ready: true });
      while (running && connected) {
        for (const id of await jobs.claim()) {
          channel.sendToQueue(queueName, Buffer.from(id), { persistent: true, messageId: id });
        }
        await channel.waitForConfirms();
        await delay(250);
      }
      if (connected) await channel.cancel(consume.consumerTag);
    } finally {
      await connection.close().catch(() => undefined);
    }
  } catch (error) {
    console.error('Worker raid en attente :', error instanceof Error ? error.message : error);
    if (running) await delay(1000);
  }
}
await pool.end();
