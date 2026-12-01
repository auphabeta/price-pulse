import type { MonitorHitPriceSource, MonitorIngestJobResultSummary } from '../src/types.ts';
import {
  claimNextMonitorIngestJob,
  cleanupOldMonitorIngestJobs,
  completeMonitorIngestJob,
  failOrRequeueMonitorIngestJob,
  getUserMonitorTaskById,
  recoverStuckMonitorIngestJobs,
  updateUserMonitorTask,
  type ClaimedMonitorIngestJob,
} from '../src/db/monitorRepository.ts';
import { ingestListingsForTask, type IngestListingsOptions } from './monitorEngine.ts';

const busyUsers = new Set<string>();
let activeWorkers = 0;
let workerStarted = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let cleanupTimer: ReturnType<typeof setInterval> | null = null;

function getWorkerConcurrency(): number {
  const n = Number(process.env.INGEST_WORKER_CONCURRENCY);
  return Number.isFinite(n) && n >= 1 ? Math.min(10, Math.round(n)) : 2;
}

export async function processClaimedIngestJob(
  job: ClaimedMonitorIngestJob,
  overrides?: Pick<IngestListingsOptions, 'evaluator' | 'notifier'>
): Promise<MonitorIngestJobResultSummary> {
  const task = await getUserMonitorTaskById(job.userUid, job.taskId);
  if (!task) {
    throw new Error(`关联监控任务 ${job.taskId} 不存在或已被删除`);
  }

  const summary: MonitorIngestJobResultSummary = {
    processed: 0,
    recommended: 0,
    filtered: 0,
    newCount: 0,
    priceChanged: 0,
    delistedCount: 0,
    priceUpdated: 0,
    autoImported: 0,
    skippedAiCount: 0,
    notificationsSent: 0,
  };

  const batchSize = 20;
  const items = job.payload;
  const totalBatches = Math.max(1, Math.ceil(items.length / batchSize));
  const source: MonitorHitPriceSource =
    job.options.source === 'playwright' || job.options.source === 'manual'
      ? job.options.source
      : 'webhook';

  for (let i = 0; i < totalBatches; i += 1) {
    const chunk = items.slice(i * batchSize, (i + 1) * batchSize);
    if (chunk.length === 0) continue;
    const isLastBatch = i === totalBatches - 1;

    // Only apply snapshot missing-item detection on the final batch when full payload is present
    // Note: for multi-batch snapshot jobs, we pass snapshot only on single-batch or handle via full set
    const batchRes = await ingestListingsForTask(job.userUid, task, chunk, {
      runAi: job.options.runAi,
      sendNotifications: job.options.sendNotifications,
      snapshot: job.options.snapshot && totalBatches === 1 && isLastBatch,
      source,
      skipTaskSummaryUpdate: true,
      evaluator: overrides?.evaluator,
      notifier: overrides?.notifier,
    });

    summary.processed += batchRes.processed;
    summary.recommended += batchRes.recommended;
    summary.filtered += batchRes.filtered;
    summary.newCount += batchRes.newCount;
    summary.priceChanged += batchRes.priceChanged;
    summary.delistedCount += batchRes.delistedCount;
    summary.priceUpdated += batchRes.priceUpdatedItems.length;
    summary.autoImported += batchRes.autoImportedItems.length;
    summary.skippedAiCount += batchRes.skippedAiCount;
    summary.notificationsSent += batchRes.notificationsSent;
  }

  // Handle multi-batch snapshot missing detection once across all items
  if (job.options.snapshot && totalBatches > 1) {
    const { buildExternalId } = await import('./monitorRules.ts');
    const { processSnapshotMissingHits } = await import('../src/db/monitorRepository.ts');
    const seen = new Set(items.map((it) => buildExternalId(it)));
    const missThreshold = Math.max(1, Number(process.env.MONITOR_MISS_THRESHOLD) || 3);
    const suspected = await processSnapshotMissingHits(job.userUid, task.id, seen, missThreshold);
    summary.delistedCount += suspected;
  }

  const runSummaryText = `异步入库 ${summary.processed} 条 · 推荐 ${summary.recommended} · 过滤 ${summary.filtered}${
    summary.priceChanged > 0 ? ` · 改价 ${summary.priceChanged}` : ''
  }${summary.skippedAiCount > 0 ? ` · 跳过AI ${summary.skippedAiCount}` : ''}`;

  await updateUserMonitorTask(job.userUid, task.id, {
    lastRunAt: new Date(),
    lastRunSummary: runSummaryText,
  });

  return summary;
}

export async function runOneIngestWorkerStep(
  overrides?: Pick<IngestListingsOptions, 'evaluator' | 'notifier'> & {
    processJob?: (job: ClaimedMonitorIngestJob) => Promise<MonitorIngestJobResultSummary>;
  }
): Promise<boolean> {
  const concurrency = getWorkerConcurrency();
  if (activeWorkers >= concurrency) return false;

  const job = await claimNextMonitorIngestJob(Array.from(busyUsers));
  if (!job) return false;

  busyUsers.add(job.userUid);
  activeWorkers += 1;

  try {
    const summary = overrides?.processJob
      ? await overrides.processJob(job)
      : await processClaimedIngestJob(job, overrides);
    await completeMonitorIngestJob(job.id, summary);
  } catch (err) {
    const msg = (err as Error)?.message || '异步入库任务执行失败';
    await failOrRequeueMonitorIngestJob(job.id, job.attempts, msg, 3).catch(() => {});
  } finally {
    busyUsers.delete(job.userUid);
    activeWorkers = Math.max(0, activeWorkers - 1);
  }
  return true;
}

export function kickIngestWorker(): void {
  const concurrency = getWorkerConcurrency();
  const slots = Math.max(0, concurrency - activeWorkers);
  for (let i = 0; i < slots; i += 1) {
    void runOneIngestWorkerStep()
      .then((didWork) => {
        if (didWork) kickIngestWorker();
      })
      .catch((err) => {
        console.error('[ingestWorker] step error:', (err as Error).message);
      });
  }
}

export function startIngestWorker(): void {
  if (workerStarted) return;
  workerStarted = true;

  // Recover jobs left in 'running' state after a crash/restart
  void recoverStuckMonitorIngestJobs(10)
    .then((count) => {
      if (count > 0) {
        console.log(`[ingestWorker] recovered ${count} stale running job(s)`);
      }
      kickIngestWorker();
    })
    .catch((err) => {
      console.error('[ingestWorker] startup recovery error:', (err as Error).message);
    });

  pollTimer = setInterval(() => {
    kickIngestWorker();
  }, 2000);

  cleanupTimer = setInterval(() => {
    void cleanupOldMonitorIngestJobs(7).catch((err) => {
      console.error('[ingestWorker] cleanup error:', (err as Error).message);
    });
  }, 24 * 60 * 60 * 1000);
}

export function stopIngestWorker(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  workerStarted = false;
}
