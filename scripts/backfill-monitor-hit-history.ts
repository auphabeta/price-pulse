import 'dotenv/config';
import crypto from 'crypto';
import { eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { monitorHitPrices, monitorHits } from '../src/db/schema.ts';

async function main() {
  // 1. Align first_seen_at, last_seen_at, and last_event_at with captured_at for legacy rows
  await db.execute(sql`
    UPDATE monitor_hits
    SET
      first_seen_at = COALESCE(first_seen_at, captured_at),
      last_seen_at = COALESCE(last_seen_at, captured_at),
      last_event_at = COALESCE(last_event_at, captured_at)
    WHERE first_seen_at IS NULL OR last_seen_at IS NULL OR last_event_at IS NULL
  `);

  // 2. Backfill at least one initial price history point for every monitor_hit lacking price history
  const hits = await db
    .select({
      id: monitorHits.id,
      userUid: monitorHits.userUid,
      price: monitorHits.price,
      capturedAt: monitorHits.capturedAt,
      firstSeenAt: monitorHits.firstSeenAt,
    })
    .from(monitorHits);

  let inserted = 0;
  for (const hit of hits) {
    const existing = await db
      .select({ id: monitorHitPrices.id })
      .from(monitorHitPrices)
      .where(eq(monitorHitPrices.hitId, hit.id))
      .limit(1);

    if (existing.length === 0) {
      await db.insert(monitorHitPrices).values({
        id: `mhp-${crypto.randomUUID().slice(0, 10)}`,
        hitId: hit.id,
        userUid: hit.userUid,
        price: hit.price,
        recordedAt: hit.firstSeenAt || hit.capturedAt,
        source: 'webhook',
      });
      inserted += 1;
    }
  }

  console.log(`Backfill complete: scanned ${hits.length} monitor_hits, inserted ${inserted} initial price points.`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
