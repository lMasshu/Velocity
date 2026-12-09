import 'dotenv/config';
import pg from 'pg';
import { connectErasureJournal, PgErasureJournal } from './infrastructure/repositories/postgres/pgErasureJournal.js';
import { PgPrivacyErasure } from './infrastructure/repositories/postgres/pgPrivacyErasure.js';
import { PgTeamRepository } from './infrastructure/repositories/postgres/pgTeamRepo.js';

async function main() {
  const url = process.env.PRIVACY_RESTORED_DATABASE_URL;
  if (!url || process.argv[2] !== '--restored-database-offline') {
    throw new Error('Indiquer la base restaurée et confirmer qu’elle est hors ligne.');
  }
  const journalPool = connectErasureJournal(url, process.env.PRIVACY_ERASURE_JOURNAL_URL);
  const restored = new pg.Pool({ connectionString: url });
  const journal = new PgErasureJournal(journalPool);
  const erasure = new PgPrivacyErasure(restored, new PgTeamRepository(restored), journal, async () => {});
  try {
    let cursor: string | null = null;
    let count = 0;
    for (;;) {
      const entries = await journal.after(cursor);
      if (!entries.length) break;
      for (const { player_id, request_id } of entries) {
        await erasure.replayOnRestoredDatabase(player_id, request_id);
        cursor = player_id;
        count += 1;
      }
    }
    console.log(`Effacements du journal réappliqués : ${count}.`);
  } finally {
    await Promise.all([journalPool.end(), restored.end()]);
  }
}

void main().catch(() => {
  console.error('Réapplication des effacements incomplète. Garder la base restaurée hors ligne.');
  process.exitCode = 1;
});
