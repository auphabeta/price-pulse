import crypto from 'crypto';
import { and, asc, desc, eq, lt, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  competitorItems,
  monitorAccounts,
  monitorHitPrices,
  monitorHits,
  monitorIngestJobs,
  monitorTasks,
  notificationChannels,
  webhookIngestTokens,
} from './schema.ts';
import type {
  MonitorAccountPublic,
  MonitorHit,
  MonitorHitEventType,
  MonitorHitPricePoint,
  MonitorHitPriceSource,
  MonitorHitStatus,
  MonitorHitVerdict,
  MonitorIngestItemInput,
  MonitorIngestJobResultSummary,
  MonitorIngestJobStatus,
  MonitorIngestJobSummary,
  MonitorTask,
  NotificationChannelPublic,
  NotificationChannelType,
  Platform,
  ServiceCategory,
  WebhookTokenPublic,
} from '../types.ts';
import { decryptApiKey, encryptApiKey, maskApiKey } from '../../server/crypto.ts';

function mapTaskRow(
  row: typeof monitorTasks.$inferSelect,
  counts?: { total: number; recommended: number }
): MonitorTask {
  return {
    id: row.id,
    name: row.name,
    naturalPrompt: row.naturalPrompt,
    keyword: row.keyword,
    category: row.category as ServiceCategory,
    minPrice: row.minPrice ?? undefined,
    maxPrice: row.maxPrice ?? undefined,
    region: row.region || undefined,
    freeShippingOnly: row.freeShippingOnly,
    excludeKeywords: Array.isArray(row.excludeKeywords) ? row.excludeKeywords : [],
    aiCriteria: row.aiCriteria,
    autoImportScore: row.autoImportScore,
    intervalMinutes: row.intervalMinutes,
    enabled: row.enabled,
    criteriaVersion: row.criteriaVersion ?? 1,
    lastRunAt: row.lastRunAt ? row.lastRunAt.toISOString() : null,
    lastRunSummary: row.lastRunSummary,
    totalHits: counts?.total ?? 0,
    recommendedHits: counts?.recommended ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapHitRow(row: typeof monitorHits.$inferSelect, taskName?: string): MonitorHit {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    externalId: row.externalId,
    platform: row.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    title: row.title,
    sellerName: row.sellerName,
    price: row.price,
    originalPrice: row.originalPrice ?? undefined,
    previousPrice: row.previousPrice ?? undefined,
    region: row.region || undefined,
    salesSignal: row.salesSignal || undefined,
    sourceUrl: row.sourceUrl,
    description: row.description,
    aiScore: row.aiScore,
    aiVerdict: (row.aiVerdict as MonitorHitVerdict) || 'pending',
    aiReason: row.aiReason,
    aiTip: row.aiTip,
    status: (row.status as MonitorHitStatus) || 'new',
    linkedItemId: row.linkedItemId ?? null,
    capturedAt: row.capturedAt.toISOString(),
    firstSeenAt: (row.firstSeenAt || row.capturedAt).toISOString(),
    lastSeenAt: (row.lastSeenAt || row.capturedAt).toISOString(),
    lastEvent: ((row.lastEvent as MonitorHitEventType) || 'new'),
    lastEventAt: (row.lastEventAt || row.capturedAt).toISOString(),
    missCount: row.missCount ?? 0,
    criteriaVersion: row.criteriaVersion ?? 1,
  };
}

function mapAccountRow(row: typeof monitorAccounts.$inferSelect): MonitorAccountPublic {
  return {
    id: row.id,
    label: row.label,
    cookieMasked: row.cookieMasked,
    proxyUrlMasked: row.proxyUrlMasked,
    status: (row.status as MonitorAccountPublic['status']) || 'unverified',
    lastCheckedAt: row.lastCheckedAt ? row.lastCheckedAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapChannelRow(row: typeof notificationChannels.$inferSelect): NotificationChannelPublic {
  return {
    id: row.id,
    type: row.type as NotificationChannelType,
    name: row.name,
    targetMasked: row.targetMasked,
    hasSecret: Boolean(row.encryptedSecret),
    enabled: row.enabled,
    notifyOnPriceDrop: row.notifyOnPriceDrop,
    notifyOnMonitorHit: row.notifyOnMonitorHit,
    lastStatus: (row.lastStatus as NotificationChannelPublic['lastStatus']) || 'idle',
    lastError: row.lastError,
    lastSentAt: row.lastSentAt ? row.lastSentAt.toISOString() : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

// ---------- Monitor Tasks ----------

export async function listUserMonitorTasks(userUid: string): Promise<MonitorTask[]> {
  const rows = await db
    .select()
    .from(monitorTasks)
    .where(eq(monitorTasks.userUid, userUid))
    .orderBy(desc(monitorTasks.updatedAt));

  if (rows.length === 0) return [];

  const hitRows = await db
    .select({
      taskId: monitorHits.taskId,
      aiVerdict: monitorHits.aiVerdict,
    })
    .from(monitorHits)
    .where(eq(monitorHits.userUid, userUid));

  const countMap = new Map<string, { total: number; recommended: number }>();
  for (const h of hitRows) {
    const entry = countMap.get(h.taskId) || { total: 0, recommended: 0 };
    entry.total += 1;
    if (h.aiVerdict === 'recommended') entry.recommended += 1;
    countMap.set(h.taskId, entry);
  }

  return rows.map((r) => mapTaskRow(r, countMap.get(r.id)));
}

export async function getUserMonitorTaskById(
  userUid: string,
  taskId: string
): Promise<MonitorTask | null> {
  const rows = await db
    .select()
    .from(monitorTasks)
    .where(and(eq(monitorTasks.id, taskId), eq(monitorTasks.userUid, userUid)))
    .limit(1);
  if (!rows[0]) return null;
  return mapTaskRow(rows[0]);
}

export async function listAllEnabledMonitorTasks(): Promise<
  Array<{ userUid: string; task: MonitorTask }>
> {
  const rows = await db
    .select()
    .from(monitorTasks)
    .where(eq(monitorTasks.enabled, true));
  return rows.map((r) => ({ userUid: r.userUid, task: mapTaskRow(r) }));
}

export async function createUserMonitorTask(
  userUid: string,
  payload: {
    name: string;
    naturalPrompt?: string;
    keyword: string;
    category?: ServiceCategory;
    minPrice?: number;
    maxPrice?: number;
    region?: string;
    freeShippingOnly?: boolean;
    excludeKeywords?: string[];
    aiCriteria?: string;
    autoImportScore?: number;
    intervalMinutes?: number;
    enabled?: boolean;
  }
): Promise<MonitorTask> {
  const now = new Date();
  const id = `mtask-${crypto.randomUUID().slice(0, 10)}`;
  const [inserted] = await db
    .insert(monitorTasks)
    .values({
      id,
      userUid,
      name: payload.name.trim(),
      naturalPrompt: (payload.naturalPrompt || '').trim(),
      keyword: payload.keyword.trim(),
      category: payload.category || '综合远程排错',
      minPrice:
        payload.minPrice !== undefined && Number.isFinite(payload.minPrice) && payload.minPrice >= 0
          ? payload.minPrice
          : null,
      maxPrice:
        payload.maxPrice !== undefined && Number.isFinite(payload.maxPrice) && payload.maxPrice > 0
          ? payload.maxPrice
          : null,
      region: (payload.region || '').trim(),
      freeShippingOnly: Boolean(payload.freeShippingOnly),
      excludeKeywords: Array.isArray(payload.excludeKeywords)
        ? payload.excludeKeywords.map((s) => String(s).trim()).filter(Boolean)
        : [],
      aiCriteria: (payload.aiCriteria || '').trim(),
      autoImportScore:
        typeof payload.autoImportScore === 'number' && payload.autoImportScore >= 60
          ? Math.min(100, Math.round(payload.autoImportScore))
          : 0,
      intervalMinutes: Math.max(5, Math.min(1440, Math.round(payload.intervalMinutes || 30))),
      enabled: payload.enabled !== false,
      createdAt: now,
      updatedAt: now,
    })
    .returning();

  return mapTaskRow(inserted);
}

export async function updateUserMonitorTask(
  userUid: string,
  taskId: string,
  patch: Partial<{
    name: string;
    keyword: string;
    category: ServiceCategory;
    minPrice: number | null;
    maxPrice: number | null;
    region: string;
    freeShippingOnly: boolean;
    excludeKeywords: string[];
    aiCriteria: string;
    autoImportScore: number;
    intervalMinutes: number;
    enabled: boolean;
    lastRunAt: Date;
    lastRunSummary: string;
  }>
): Promise<MonitorTask | null> {
  const updateSet: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) updateSet.name = patch.name.trim();
  if (patch.keyword !== undefined) updateSet.keyword = patch.keyword.trim();
  if (patch.category !== undefined) updateSet.category = patch.category;
  if (patch.minPrice !== undefined) updateSet.minPrice = patch.minPrice;
  if (patch.maxPrice !== undefined) updateSet.maxPrice = patch.maxPrice;
  if (patch.region !== undefined) updateSet.region = patch.region.trim();
  if (patch.freeShippingOnly !== undefined) updateSet.freeShippingOnly = patch.freeShippingOnly;
  if (patch.excludeKeywords !== undefined) {
    updateSet.excludeKeywords = patch.excludeKeywords.map((s) => s.trim()).filter(Boolean);
  }
  if (patch.aiCriteria !== undefined) updateSet.aiCriteria = patch.aiCriteria.trim();
  if (patch.autoImportScore !== undefined) {
    updateSet.autoImportScore =
      patch.autoImportScore >= 60 ? Math.min(100, Math.round(patch.autoImportScore)) : 0;
  }
  if (patch.intervalMinutes !== undefined) {
    updateSet.intervalMinutes = Math.max(5, Math.min(1440, Math.round(patch.intervalMinutes)));
  }
  if (patch.enabled !== undefined) updateSet.enabled = Boolean(patch.enabled);
  if (patch.lastRunAt !== undefined) updateSet.lastRunAt = patch.lastRunAt;
  if (patch.lastRunSummary !== undefined) updateSet.lastRunSummary = patch.lastRunSummary;

  const criteriaFieldsChanged =
    patch.minPrice !== undefined ||
    patch.maxPrice !== undefined ||
    patch.region !== undefined ||
    patch.freeShippingOnly !== undefined ||
    patch.excludeKeywords !== undefined ||
    patch.aiCriteria !== undefined;

  if (criteriaFieldsChanged) {
    updateSet.criteriaVersion = sql`${monitorTasks.criteriaVersion} + 1`;
  }

  const updated = await db
    .update(monitorTasks)
    .set(updateSet)
    .where(and(eq(monitorTasks.id, taskId), eq(monitorTasks.userUid, userUid)))
    .returning();

  if (!updated[0]) return null;
  return mapTaskRow(updated[0]);
}

export async function deleteUserMonitorTask(userUid: string, taskId: string): Promise<boolean> {
  const deleted = await db
    .delete(monitorTasks)
    .where(and(eq(monitorTasks.id, taskId), eq(monitorTasks.userUid, userUid)))
    .returning({ id: monitorTasks.id });
  return deleted.length > 0;
}

// ---------- Monitor Hits ----------

export async function listUserMonitorHits(userUid: string, limit = 80): Promise<MonitorHit[]> {
  const [hits, tasks] = await Promise.all([
    db
      .select()
      .from(monitorHits)
      .where(eq(monitorHits.userUid, userUid))
      .orderBy(desc(monitorHits.lastEventAt), desc(monitorHits.capturedAt))
      .limit(limit),
    db
      .select({ id: monitorTasks.id, name: monitorTasks.name })
      .from(monitorTasks)
      .where(eq(monitorTasks.userUid, userUid)),
  ]);

  const taskNameMap = new Map(tasks.map((t) => [t.id, t.name]));
  return hits.map((h) => mapHitRow(h, taskNameMap.get(h.taskId)));
}

export async function getUserMonitorHitById(
  userUid: string,
  hitId: string
): Promise<MonitorHit | null> {
  const rows = await db
    .select()
    .from(monitorHits)
    .where(and(eq(monitorHits.id, hitId), eq(monitorHits.userUid, userUid)))
    .limit(1);
  if (!rows[0]) return null;
  return mapHitRow(rows[0]);
}

export async function findExistingMonitorHit(
  userUid: string,
  taskId: string,
  externalId: string
): Promise<MonitorHit | null> {
  const rows = await db
    .select()
    .from(monitorHits)
    .where(
      and(
        eq(monitorHits.userUid, userUid),
        eq(monitorHits.taskId, taskId),
        eq(monitorHits.externalId, externalId)
      )
    )
    .limit(1);
  return rows[0] ? mapHitRow(rows[0]) : null;
}

export async function upsertMonitorHit(
  userUid: string,
  payload: {
    taskId: string;
    externalId: string;
    platform: Platform;
    title: string;
    sellerName: string;
    price: number;
    originalPrice?: number;
    previousPrice?: number | null;
    region?: string;
    salesSignal?: string;
    sourceUrl: string;
    description: string;
    aiScore: number;
    aiVerdict: MonitorHitVerdict;
    aiReason: string;
    aiTip: string;
    status: MonitorHitStatus;
    linkedItemId?: string | null;
    lastEvent?: MonitorHitEventType;
    updateEventTimestamp?: boolean;
    missCount?: number;
    criteriaVersion?: number;
  }
): Promise<MonitorHit> {
  const now = new Date();
  const id = `mhit-${crypto.randomUUID().slice(0, 10)}`;
  const lastEvent: MonitorHitEventType = payload.lastEvent || 'new';
  const missCount = payload.missCount ?? 0;
  const criteriaVersion = payload.criteriaVersion ?? 1;

  const conflictSet: Record<string, unknown> = {
    title: payload.title,
    sellerName: payload.sellerName,
    price: payload.price,
    originalPrice: payload.originalPrice ?? null,
    region: payload.region || '',
    salesSignal: payload.salesSignal || '',
    sourceUrl: payload.sourceUrl,
    description: payload.description,
    aiScore: payload.aiScore,
    aiVerdict: payload.aiVerdict,
    aiReason: payload.aiReason,
    aiTip: payload.aiTip,
    // Never overwrite user-managed 'ignored' or 'imported' statuses
    status: sql`CASE WHEN ${monitorHits.status} IN ('ignored', 'imported') THEN ${monitorHits.status} ELSE ${payload.status} END`,
    linkedItemId: sql`COALESCE(${monitorHits.linkedItemId}, ${payload.linkedItemId ?? null})`,
    lastSeenAt: now,
    missCount,
    criteriaVersion,
  };

  if (payload.previousPrice !== undefined) {
    conflictSet.previousPrice = payload.previousPrice;
  }
  if (payload.updateEventTimestamp) {
    conflictSet.lastEvent = lastEvent;
    conflictSet.lastEventAt = now;
  }

  const [saved] = await db
    .insert(monitorHits)
    .values({
      id,
      userUid,
      taskId: payload.taskId,
      externalId: payload.externalId,
      platform: payload.platform,
      title: payload.title,
      sellerName: payload.sellerName,
      price: payload.price,
      originalPrice: payload.originalPrice ?? null,
      previousPrice: payload.previousPrice ?? null,
      region: payload.region || '',
      salesSignal: payload.salesSignal || '',
      sourceUrl: payload.sourceUrl,
      description: payload.description,
      aiScore: payload.aiScore,
      aiVerdict: payload.aiVerdict,
      aiReason: payload.aiReason,
      aiTip: payload.aiTip,
      status: payload.status,
      linkedItemId: payload.linkedItemId ?? null,
      capturedAt: now,
      firstSeenAt: now,
      lastSeenAt: now,
      lastEvent,
      lastEventAt: now,
      missCount,
      criteriaVersion,
    })
    .onConflictDoUpdate({
      target: [monitorHits.userUid, monitorHits.taskId, monitorHits.externalId],
      set: conflictSet,
    })
    .returning();

  return mapHitRow(saved);
}

export async function recordMonitorHitPrice(
  userUid: string,
  hitId: string,
  price: number,
  source: MonitorHitPriceSource = 'webhook',
  recordedAt?: Date
): Promise<MonitorHitPricePoint> {
  const id = `mhp-${crypto.randomUUID().slice(0, 10)}`;
  const [inserted] = await db
    .insert(monitorHitPrices)
    .values({
      id,
      hitId,
      userUid,
      price,
      recordedAt: recordedAt || new Date(),
      source,
    })
    .returning();

  return {
    id: inserted.id,
    hitId: inserted.hitId,
    price: inserted.price,
    recordedAt: inserted.recordedAt.toISOString(),
    source: (inserted.source as MonitorHitPriceSource) || 'webhook',
  };
}

export async function listMonitorHitPrices(
  userUid: string,
  hitId: string,
  limit = 200
): Promise<MonitorHitPricePoint[]> {
  const rows = await db
    .select()
    .from(monitorHitPrices)
    .where(and(eq(monitorHitPrices.hitId, hitId), eq(monitorHitPrices.userUid, userUid)))
    .orderBy(asc(monitorHitPrices.recordedAt))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    hitId: r.hitId,
    price: r.price,
    recordedAt: r.recordedAt.toISOString(),
    source: (r.source as MonitorHitPriceSource) || 'webhook',
  }));
}

export async function processSnapshotMissingHits(
  userUid: string,
  taskId: string,
  seenExternalIds: Set<string>,
  missThreshold = 3
): Promise<number> {
  const candidates = await db
    .select()
    .from(monitorHits)
    .where(and(eq(monitorHits.userUid, userUid), eq(monitorHits.taskId, taskId)));

  let newlyDelisted = 0;
  const now = new Date();
  for (const row of candidates) {
    if (seenExternalIds.has(row.externalId)) continue;
    if (row.lastEvent === 'delisted') continue;

    const nextMiss = (row.missCount ?? 0) + 1;
    if (nextMiss >= missThreshold) {
      const tipSuffix = `疑似下架（连续 ${nextMiss} 次完整快照未出现）`;
      const nextTip = row.aiTip.includes('疑似下架')
        ? row.aiTip
        : row.aiTip
          ? `${tipSuffix} · ${row.aiTip}`
          : tipSuffix;
      await db
        .update(monitorHits)
        .set({
          missCount: nextMiss,
          lastEvent: 'delisted',
          lastEventAt: now,
          aiTip: nextTip,
        })
        .where(eq(monitorHits.id, row.id));
      newlyDelisted += 1;
    } else {
      await db
        .update(monitorHits)
        .set({ missCount: nextMiss })
        .where(eq(monitorHits.id, row.id));
    }
  }
  return newlyDelisted;
}

export async function updateMonitorHitStatus(
  userUid: string,
  hitId: string,
  status: MonitorHitStatus,
  linkedItemId?: string | null
): Promise<MonitorHit | null> {
  const updateSet: Record<string, unknown> = { status };
  if (linkedItemId !== undefined) updateSet.linkedItemId = linkedItemId;
  const rows = await db
    .update(monitorHits)
    .set(updateSet)
    .where(and(eq(monitorHits.id, hitId), eq(monitorHits.userUid, userUid)))
    .returning();
  return rows[0] ? mapHitRow(rows[0]) : null;
}

export async function deleteUserMonitorHit(userUid: string, hitId: string): Promise<boolean> {
  const deleted = await db
    .delete(monitorHits)
    .where(and(eq(monitorHits.id, hitId), eq(monitorHits.userUid, userUid)))
    .returning({ id: monitorHits.id });
  return deleted.length > 0;
}

// ---------- Monitor Ingest Jobs (PostgreSQL Queue) ----------

function mapJobRow(
  row: typeof monitorIngestJobs.$inferSelect,
  taskName?: string
): MonitorIngestJobSummary {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName,
    itemCount: row.itemCount,
    status: (row.status as MonitorIngestJobStatus) || 'queued',
    attempts: row.attempts,
    result: row.result ?? null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
  };
}

export interface ClaimedMonitorIngestJob {
  id: string;
  userUid: string;
  taskId: string;
  payload: MonitorIngestItemInput[];
  options: { runAi: boolean; sendNotifications: boolean; snapshot: boolean; source?: string };
  itemCount: number;
  attempts: number;
}

export async function createMonitorIngestJob(
  userUid: string,
  taskId: string,
  payload: MonitorIngestItemInput[],
  options: { runAi: boolean; sendNotifications: boolean; snapshot: boolean; source?: string }
): Promise<MonitorIngestJobSummary> {
  const id = `mjob-${crypto.randomUUID().slice(0, 12)}`;
  const [inserted] = await db
    .insert(monitorIngestJobs)
    .values({
      id,
      userUid,
      taskId,
      payload,
      options,
      itemCount: payload.length,
      status: 'queued',
      attempts: 0,
      result: null,
      error: '',
      createdAt: new Date(),
    })
    .returning();
  return mapJobRow(inserted);
}

export async function getMonitorIngestJobById(
  userUid: string,
  jobId: string
): Promise<MonitorIngestJobSummary | null> {
  const rows = await db
    .select()
    .from(monitorIngestJobs)
    .where(and(eq(monitorIngestJobs.id, jobId), eq(monitorIngestJobs.userUid, userUid)))
    .limit(1);
  if (!rows[0]) return null;
  const task = await getUserMonitorTaskById(userUid, rows[0].taskId);
  return mapJobRow(rows[0], task?.name);
}

export async function listRecentMonitorIngestJobs(
  userUid: string,
  limit = 10
): Promise<MonitorIngestJobSummary[]> {
  const [jobs, tasks] = await Promise.all([
    db
      .select()
      .from(monitorIngestJobs)
      .where(eq(monitorIngestJobs.userUid, userUid))
      .orderBy(desc(monitorIngestJobs.createdAt))
      .limit(limit),
    db
      .select({ id: monitorTasks.id, name: monitorTasks.name })
      .from(monitorTasks)
      .where(eq(monitorTasks.userUid, userUid)),
  ]);
  const taskNameMap = new Map(tasks.map((t) => [t.id, t.name]));
  return jobs.map((j) => mapJobRow(j, taskNameMap.get(j.taskId)));
}

export async function claimNextMonitorIngestJob(
  busyUserUids: string[]
): Promise<ClaimedMonitorIngestJob | null> {
  const excludeClause =
    busyUserUids.length > 0
      ? sql`AND user_uid NOT IN (${sql.join(
          busyUserUids.map((uid) => sql`${uid}`),
          sql`, `
        )})`
      : sql``;

  const result = await db.execute(sql`
    UPDATE monitor_ingest_jobs
    SET status = 'running', started_at = NOW(), attempts = attempts + 1
    WHERE id = (
      SELECT id
      FROM monitor_ingest_jobs
      WHERE status = 'queued'
      ${excludeClause}
      ORDER BY created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id, user_uid, task_id, payload, options, item_count, attempts
  `);

  const rows = (result as unknown as { rows?: Array<Record<string, unknown>> }).rows || [];
  const row = rows[0];
  if (!row) return null;

  return {
    id: String(row.id),
    userUid: String(row.user_uid),
    taskId: String(row.task_id),
    payload: Array.isArray(row.payload) ? (row.payload as MonitorIngestItemInput[]) : [],
    options:
      row.options && typeof row.options === 'object'
        ? (row.options as {
            runAi: boolean;
            sendNotifications: boolean;
            snapshot: boolean;
            source?: string;
          })
        : { runAi: true, sendNotifications: true, snapshot: false },
    itemCount: Number(row.item_count || 0),
    attempts: Number(row.attempts || 1),
  };
}

export async function completeMonitorIngestJob(
  jobId: string,
  resultSummary: MonitorIngestJobResultSummary
): Promise<void> {
  await db
    .update(monitorIngestJobs)
    .set({
      status: 'done',
      result: resultSummary,
      error: '',
      finishedAt: new Date(),
    })
    .where(eq(monitorIngestJobs.id, jobId));
}

export async function failOrRequeueMonitorIngestJob(
  jobId: string,
  attempts: number,
  errorMessage: string,
  maxAttempts = 3
): Promise<'queued' | 'failed'> {
  const nextStatus = attempts < maxAttempts ? 'queued' : 'failed';
  await db
    .update(monitorIngestJobs)
    .set({
      status: nextStatus,
      error: errorMessage.slice(0, 500),
      finishedAt: nextStatus === 'failed' ? new Date() : null,
    })
    .where(eq(monitorIngestJobs.id, jobId));
  return nextStatus;
}

export async function recoverStuckMonitorIngestJobs(staleMinutes = 10): Promise<number> {
  const cutoff = new Date(Date.now() - staleMinutes * 60 * 1000);
  const recovered = await db
    .update(monitorIngestJobs)
    .set({ status: 'queued' })
    .where(and(eq(monitorIngestJobs.status, 'running'), lt(monitorIngestJobs.startedAt, cutoff)))
    .returning({ id: monitorIngestJobs.id });
  return recovered.length;
}

export async function cleanupOldMonitorIngestJobs(days = 7): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const removed = await db
    .delete(monitorIngestJobs)
    .where(and(eq(monitorIngestJobs.status, 'done'), lt(monitorIngestJobs.finishedAt, cutoff)))
    .returning({ id: monitorIngestJobs.id });
  return removed.length;
}

/**
 * Find an existing CompetitorItem owned by this user matching either sourceUrl or (sellerName + title).
 */
export async function findMatchingCompetitorItem(
  userUid: string,
  input: { sourceUrl?: string; title: string; sellerName: string }
): Promise<{ id: string; title: string; currentPrice: number } | null> {
  const cleanUrl = (input.sourceUrl || '').trim();
  const rows = await db
    .select({
      id: competitorItems.id,
      title: competitorItems.title,
      sellerName: competitorItems.sellerName,
      sourceUrl: competitorItems.sourceUrl,
      currentPrice: competitorItems.currentPrice,
    })
    .from(competitorItems)
    .where(eq(competitorItems.userUid, userUid));

  if (cleanUrl) {
    const byUrl = rows.find((r) => r.sourceUrl && r.sourceUrl.trim() === cleanUrl);
    if (byUrl) return { id: byUrl.id, title: byUrl.title, currentPrice: byUrl.currentPrice };
  }

  const normTitle = input.title.trim().toLowerCase();
  const normSeller = input.sellerName.trim().toLowerCase();
  const byTitleAndSeller = rows.find(
    (r) =>
      r.title.trim().toLowerCase() === normTitle &&
      (normSeller === '' ||
        normSeller === '未知卖家' ||
        r.sellerName.trim().toLowerCase() === normSeller)
  );
  if (byTitleAndSeller) {
    return {
      id: byTitleAndSeller.id,
      title: byTitleAndSeller.title,
      currentPrice: byTitleAndSeller.currentPrice,
    };
  }
  return null;
}

// ---------- Monitor Accounts (Encrypted Xianyu Cookies) ----------

export async function listUserMonitorAccounts(userUid: string): Promise<MonitorAccountPublic[]> {
  const rows = await db
    .select()
    .from(monitorAccounts)
    .where(eq(monitorAccounts.userUid, userUid))
    .orderBy(desc(monitorAccounts.updatedAt));
  return rows.map(mapAccountRow);
}

export async function getActiveDecryptedMonitorAccount(
  userUid: string
): Promise<{ id: string; label: string; cookieRaw: string; proxyUrl: string } | null> {
  const rows = await db
    .select()
    .from(monitorAccounts)
    .where(eq(monitorAccounts.userUid, userUid))
    .orderBy(desc(monitorAccounts.updatedAt))
    .limit(1);
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    label: rows[0].label,
    cookieRaw: decryptApiKey(rows[0].encryptedCookie),
    proxyUrl: rows[0].encryptedProxyUrl ? decryptApiKey(rows[0].encryptedProxyUrl) : '',
  };
}

export async function createUserMonitorAccount(
  userUid: string,
  payload: { label: string; cookieRaw: string; proxyUrl?: string }
): Promise<MonitorAccountPublic> {
  const cleanCookie = payload.cookieRaw.trim();
  if (cleanCookie.length < 10) {
    throw new Error('请粘贴完整的闲鱼登录 Cookie（JSON 数组或 Header 字符串）。');
  }
  const cleanProxy = (payload.proxyUrl || '').trim();
  const id = `macc-${crypto.randomUUID().slice(0, 10)}`;
  const [inserted] = await db
    .insert(monitorAccounts)
    .values({
      id,
      userUid,
      label: payload.label.trim() || '闲鱼监控账号',
      encryptedCookie: encryptApiKey(cleanCookie),
      cookieMasked: maskApiKey(cleanCookie.replace(/\s+/g, ' ').slice(0, 64)),
      encryptedProxyUrl: cleanProxy ? encryptApiKey(cleanProxy) : '',
      proxyUrlMasked: cleanProxy ? maskApiKey(cleanProxy) : '',
      status: 'active',
      lastCheckedAt: new Date(),
      updatedAt: new Date(),
    })
    .returning();
  return mapAccountRow(inserted);
}

export async function deleteUserMonitorAccount(
  userUid: string,
  accountId: string
): Promise<boolean> {
  const deleted = await db
    .delete(monitorAccounts)
    .where(and(eq(monitorAccounts.id, accountId), eq(monitorAccounts.userUid, userUid)))
    .returning({ id: monitorAccounts.id });
  return deleted.length > 0;
}

// ---------- Webhook Ingest Token ----------

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export async function getUserWebhookTokenPublic(userUid: string): Promise<WebhookTokenPublic> {
  const rows = await db
    .select()
    .from(webhookIngestTokens)
    .where(eq(webhookIngestTokens.userUid, userUid))
    .limit(1);
  if (!rows[0]) {
    return { hasToken: false, tokenPrefix: '', lastUsedAt: null, updatedAt: null };
  }
  return {
    hasToken: true,
    tokenPrefix: rows[0].tokenPrefix,
    lastUsedAt: rows[0].lastUsedAt ? rows[0].lastUsedAt.toISOString() : null,
    updatedAt: rows[0].updatedAt.toISOString(),
  };
}

export async function rotateUserWebhookToken(
  userUid: string
): Promise<{ token: string; meta: WebhookTokenPublic }> {
  const rawToken = `jmr_ingest_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(rawToken);
  const tokenPrefix = `${rawToken.slice(0, 16)}••••${rawToken.slice(-4)}`;
  const now = new Date();

  const existing = await db
    .select({ userUid: webhookIngestTokens.userUid })
    .from(webhookIngestTokens)
    .where(eq(webhookIngestTokens.userUid, userUid))
    .limit(1);

  if (existing[0]) {
    await db
      .update(webhookIngestTokens)
      .set({ tokenHash, tokenPrefix, updatedAt: now })
      .where(eq(webhookIngestTokens.userUid, userUid));
  } else {
    await db.insert(webhookIngestTokens).values({
      userUid,
      tokenHash,
      tokenPrefix,
      updatedAt: now,
    });
  }

  return {
    token: rawToken,
    meta: {
      hasToken: true,
      tokenPrefix,
      lastUsedAt: null,
      updatedAt: now.toISOString(),
    },
  };
}

export async function resolveUserByWebhookToken(rawToken: string): Promise<string | null> {
  const clean = rawToken.trim();
  if (!clean || !clean.startsWith('jmr_ingest_')) return null;
  const hashed = hashToken(clean);
  const rows = await db
    .select()
    .from(webhookIngestTokens)
    .where(eq(webhookIngestTokens.tokenHash, hashed))
    .limit(1);
  if (!rows[0]) return null;
  await db
    .update(webhookIngestTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(webhookIngestTokens.userUid, rows[0].userUid));
  return rows[0].userUid;
}

// ---------- Multi-Channel Notification Channels ----------

export async function listUserNotificationChannels(
  userUid: string
): Promise<NotificationChannelPublic[]> {
  const rows = await db
    .select()
    .from(notificationChannels)
    .where(eq(notificationChannels.userUid, userUid))
    .orderBy(desc(notificationChannels.updatedAt));
  return rows.map(mapChannelRow);
}

export async function listActiveDecryptedNotificationChannels(
  userUid: string,
  eventType: 'price_drop' | 'monitor_hit'
): Promise<
  Array<{
    id: string;
    type: NotificationChannelType;
    name: string;
    targetUrl: string;
    secret: string;
  }>
> {
  const rows = await db
    .select()
    .from(notificationChannels)
    .where(and(eq(notificationChannels.userUid, userUid), eq(notificationChannels.enabled, true)));

  return rows
    .filter((r) => (eventType === 'price_drop' ? r.notifyOnPriceDrop : r.notifyOnMonitorHit))
    .map((r) => ({
      id: r.id,
      type: r.type as NotificationChannelType,
      name: r.name,
      targetUrl: decryptApiKey(r.encryptedTarget),
      secret: r.encryptedSecret ? decryptApiKey(r.encryptedSecret) : '',
    }));
}

export async function getDecryptedNotificationChannelById(
  userUid: string,
  channelId: string
): Promise<{
  id: string;
  type: NotificationChannelType;
  name: string;
  targetUrl: string;
  secret: string;
} | null> {
  const rows = await db
    .select()
    .from(notificationChannels)
    .where(and(eq(notificationChannels.id, channelId), eq(notificationChannels.userUid, userUid)))
    .limit(1);
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    type: rows[0].type as NotificationChannelType,
    name: rows[0].name,
    targetUrl: decryptApiKey(rows[0].encryptedTarget),
    secret: rows[0].encryptedSecret ? decryptApiKey(rows[0].encryptedSecret) : '',
  };
}

export async function createUserNotificationChannel(
  userUid: string,
  payload: {
    type: NotificationChannelType;
    name: string;
    targetUrl: string;
    secret?: string;
    enabled?: boolean;
    notifyOnPriceDrop?: boolean;
    notifyOnMonitorHit?: boolean;
  }
): Promise<NotificationChannelPublic> {
  const id = `nch-${crypto.randomUUID().slice(0, 10)}`;
  const cleanTarget = payload.targetUrl.trim();
  const cleanSecret = (payload.secret || '').trim();
  const [inserted] = await db
    .insert(notificationChannels)
    .values({
      id,
      userUid,
      type: payload.type,
      name: payload.name.trim(),
      encryptedTarget: encryptApiKey(cleanTarget),
      targetMasked: maskApiKey(cleanTarget),
      encryptedSecret: cleanSecret ? encryptApiKey(cleanSecret) : '',
      enabled: payload.enabled !== false,
      notifyOnPriceDrop: payload.notifyOnPriceDrop !== false,
      notifyOnMonitorHit: payload.notifyOnMonitorHit !== false,
      lastStatus: 'idle',
      lastError: '',
      updatedAt: new Date(),
    })
    .returning();
  return mapChannelRow(inserted);
}

export async function updateUserNotificationChannel(
  userUid: string,
  channelId: string,
  patch: Partial<{
    name: string;
    targetUrl: string;
    secret: string;
    enabled: boolean;
    notifyOnPriceDrop: boolean;
    notifyOnMonitorHit: boolean;
  }>
): Promise<NotificationChannelPublic | null> {
  const updateSet: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.name !== undefined) updateSet.name = patch.name.trim();
  if (patch.targetUrl !== undefined && patch.targetUrl.trim()) {
    updateSet.encryptedTarget = encryptApiKey(patch.targetUrl.trim());
    updateSet.targetMasked = maskApiKey(patch.targetUrl.trim());
  }
  if (patch.secret !== undefined) {
    updateSet.encryptedSecret = patch.secret.trim() ? encryptApiKey(patch.secret.trim()) : '';
  }
  if (patch.enabled !== undefined) updateSet.enabled = Boolean(patch.enabled);
  if (patch.notifyOnPriceDrop !== undefined) {
    updateSet.notifyOnPriceDrop = Boolean(patch.notifyOnPriceDrop);
  }
  if (patch.notifyOnMonitorHit !== undefined) {
    updateSet.notifyOnMonitorHit = Boolean(patch.notifyOnMonitorHit);
  }

  const rows = await db
    .update(notificationChannels)
    .set(updateSet)
    .where(and(eq(notificationChannels.id, channelId), eq(notificationChannels.userUid, userUid)))
    .returning();
  return rows[0] ? mapChannelRow(rows[0]) : null;
}

export async function recordNotificationChannelDelivery(
  channelId: string,
  ok: boolean,
  errorMessage = ''
): Promise<void> {
  await db
    .update(notificationChannels)
    .set({
      lastStatus: ok ? 'ok' : 'error',
      lastError: ok ? '' : errorMessage.slice(0, 300),
      lastSentAt: new Date(),
      updatedAt: sql`NOW()`,
    })
    .where(eq(notificationChannels.id, channelId));
}

export async function deleteUserNotificationChannel(
  userUid: string,
  channelId: string
): Promise<boolean> {
  const deleted = await db
    .delete(notificationChannels)
    .where(and(eq(notificationChannels.id, channelId), eq(notificationChannels.userUid, userUid)))
    .returning({ id: notificationChannels.id });
  return deleted.length > 0;
}
