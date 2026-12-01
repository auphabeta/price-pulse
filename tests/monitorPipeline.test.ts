import 'dotenv/config';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { eq } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import { users } from '../src/db/schema.ts';
import {
  createMonitorIngestJob,
  createUserMonitorTask,
  getMonitorIngestJobById,
  listMonitorHitPrices,
  listUserMonitorHits,
  updateMonitorHitStatus,
  updateUserMonitorTask,
} from '../src/db/monitorRepository.ts';
import { ingestListingsForTask, type MonitorEvaluatorFn, type MonitorNotifierFn } from '../server/monitorEngine.ts';
import { runOneIngestWorkerStep } from '../server/ingestWorker.ts';

const testUid = `test_monitor_uid_${crypto.randomBytes(6).toString('hex')}`;
let dbAvailable = false;

before(async () => {
  if (!process.env.SQL_HOST || !process.env.SQL_DB_NAME) {
    return;
  }
  try {
    await db
      .insert(users)
      .values({
        uid: testUid,
        email: `${testUid}@example.test`,
      })
      .onConflictDoNothing();
    dbAvailable = true;
  } catch (err) {
    console.warn('[monitorPipeline.test] Skipping DB tests:', (err as Error).message);
    dbAvailable = false;
  }
});

after(async () => {
  if (dbAvailable) {
    try {
      await db.delete(users).where(eq(users.uid, testUid));
    } catch {
      // ignore cleanup error
    }
  }
  await createPool().end().catch(() => {});
});

test('seen item unchanged skips AI, and ignored status is preserved on re-ingest', async (t) => {
  if (!dbAvailable) return t.skip('PostgreSQL env not available');

  const task = await createUserMonitorTask(testUid, {
    name: '去重与忽略保留测试任务',
    keyword: 'FastGPT',
    category: 'FastGPT',
    maxPrice: 150,
    excludeKeywords: ['教程'],
    aiCriteria: '真人一对一远程部署',
    autoImportScore: 0,
    intervalMinutes: 30,
    enabled: true,
  });

  let aiCalls = 0;
  const mockEvaluator: MonitorEvaluatorFn = async () => {
    aiCalls += 1;
    return {
      score: 88,
      verdict: 'recommended',
      reason: '优质远程部署服务',
      tip: '可直接联系卖家',
    };
  };
  const mockNotifier: MonitorNotifierFn = async () => 0;

  const listing = {
    externalId: 'item-dedup-001',
    title: 'FastGPT 本地部署一对一包通',
    price: 88,
    sellerName: '测试卖家A',
    region: '杭州',
    freeShipping: true,
  };

  // First ingest -> AI called once
  const r1 = await ingestListingsForTask(testUid, task, [listing], {
    sendNotifications: false,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(aiCalls, 1);
  assert.equal(r1.newCount, 1);
  assert.equal(r1.skippedAiCount, 0);

  // Second ingest unchanged -> AI skipped
  const r2 = await ingestListingsForTask(testUid, task, [listing], {
    sendNotifications: false,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(aiCalls, 1);
  assert.equal(r2.skippedAiCount, 1);

  // User marks hit as ignored -> third ingest must preserve ignored status
  const hitId = r1.hits[0].id;
  await updateMonitorHitStatus(testUid, hitId, 'ignored');

  const r3 = await ingestListingsForTask(
    testUid,
    task,
    [{ ...listing, price: 78 }],
    {
      sendNotifications: false,
      evaluator: mockEvaluator,
      notifier: mockNotifier,
    }
  );
  assert.equal(r3.hits[0].status, 'ignored');

  // Updating task criteria increments criteriaVersion and triggers AI re-evaluation
  const updatedTask = await updateUserMonitorTask(testUid, task.id, {
    aiCriteria: '必须支持 Milvus 向量库调优',
  });
  assert.ok(updatedTask);
  assert.equal(updatedTask.criteriaVersion, task.criteriaVersion + 1);

  await ingestListingsForTask(testUid, updatedTask, [{ ...listing, price: 78 }], {
    sendNotifications: false,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(aiCalls, 2);
});

test('price trajectory 100 -> 90 -> 90 -> 95 records 3 points and notifies drop once', async (t) => {
  if (!dbAvailable) return t.skip('PostgreSQL env not available');

  const task = await createUserMonitorTask(testUid, {
    name: '价格轨迹测试任务',
    keyword: 'Dify',
    category: 'Dify',
    maxPrice: 120,
    excludeKeywords: [],
    aiCriteria: '远程安装',
    autoImportScore: 0,
    intervalMinutes: 30,
    enabled: true,
  });

  const mockEvaluator: MonitorEvaluatorFn = async () => ({
    score: 84,
    verdict: 'recommended',
    reason: '符合条件',
    tip: '关注价格变动',
  });

  const notifyEvents: string[] = [];
  const mockNotifier: MonitorNotifierFn = async (_uid, eventType) => {
    notifyEvents.push(eventType);
    return 1;
  };

  const base = {
    externalId: 'item-traj-001',
    title: 'Dify 私有化部署',
    sellerName: '轨迹卖家',
    freeShipping: true,
  };

  const r1 = await ingestListingsForTask(testUid, task, [{ ...base, price: 100 }], {
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(r1.hits[0].lastEvent, 'new');

  const r2 = await ingestListingsForTask(testUid, task, [{ ...base, price: 90 }], {
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(r2.hits[0].lastEvent, 'price_down');
  assert.equal(r2.hits[0].previousPrice, 100);

  const r3 = await ingestListingsForTask(testUid, task, [{ ...base, price: 90 }], {
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(r3.priceChanged, 0);

  const r4 = await ingestListingsForTask(testUid, task, [{ ...base, price: 95 }], {
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  assert.equal(r4.hits[0].lastEvent, 'price_up');
  assert.equal(r4.hits[0].previousPrice, 90);

  const prices = await listMonitorHitPrices(testUid, r1.hits[0].id);
  assert.equal(prices.length, 3);
  assert.deepEqual(
    prices.map((p) => p.price),
    [100, 90, 95]
  );

  // Drop notifier fired exactly once
  const dropNotifications = notifyEvents.filter((e) => e === 'hit_price_down');
  assert.equal(dropNotifications.length, 1);
});

test('previously filtered item re-evaluates AI when price drops into budget', async (t) => {
  if (!dbAvailable) return t.skip('PostgreSQL env not available');

  const task = await createUserMonitorTask(testUid, {
    name: '降价重评测试',
    keyword: 'Ollama',
    category: 'FastGPT',
    maxPrice: 100,
    excludeKeywords: [],
    aiCriteria: '本地部署',
    autoImportScore: 0,
    intervalMinutes: 30,
    enabled: true,
  });

  let aiCalls = 0;
  const mockEvaluator: MonitorEvaluatorFn = async () => {
    aiCalls += 1;
    return {
      score: 90,
      verdict: 'recommended',
      reason: '降价后满足预算且高性价比',
      tip: '建议关注',
    };
  };

  const base = {
    externalId: 'item-reval-001',
    title: 'Ollama GPU 加速部署',
    sellerName: '卖家R',
  };

  // Initial price 150 -> hard-rule filtered (AI not called)
  const r1 = await ingestListingsForTask(testUid, task, [{ ...base, price: 150 }], {
    sendNotifications: false,
    evaluator: mockEvaluator,
    notifier: async () => 0,
  });
  assert.equal(r1.hits[0].aiVerdict, 'filtered');
  assert.equal(aiCalls, 0);

  // Price drops to 80 -> re-evaluates AI and becomes recommended!
  const r2 = await ingestListingsForTask(testUid, task, [{ ...base, price: 80 }], {
    sendNotifications: false,
    evaluator: mockEvaluator,
    notifier: async () => 0,
  });
  assert.equal(aiCalls, 1);
  assert.equal(r2.hits[0].aiVerdict, 'recommended');
});

test('snapshot missing-item detection marks suspected delisted after 3 misses and relists on return', async (t) => {
  if (!dbAvailable) return t.skip('PostgreSQL env not available');

  const task = await createUserMonitorTask(testUid, {
    name: '快照下架检测测试',
    keyword: 'Docker',
    category: 'Dify',
    maxPrice: 150,
    excludeKeywords: [],
    aiCriteria: '排错',
    autoImportScore: 0,
    intervalMinutes: 30,
    enabled: true,
  });

  const mockEvaluator: MonitorEvaluatorFn = async () => ({
    score: 82,
    verdict: 'recommended',
    reason: '推荐',
    tip: '正常',
  });
  let delistedNotifies = 0;
  const mockNotifier: MonitorNotifierFn = async (_u, eventType) => {
    if (eventType === 'hit_delisted') delistedNotifies += 1;
    return 1;
  };

  const itemA = { externalId: 'snap-A', title: 'Docker 排错A', price: 60, sellerName: 'S1' };
  const itemB = { externalId: 'snap-B', title: 'Docker 排错B', price: 70, sellerName: 'S2' };

  await ingestListingsForTask(testUid, task, [itemA, itemB], {
    snapshot: true,
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });

  // Non-snapshot ingest missing itemA must NOT increment missCount
  await ingestListingsForTask(testUid, task, [itemB], {
    snapshot: false,
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  let hits = await listUserMonitorHits(testUid, 20);
  let hitA = hits.find((h) => h.taskId === task.id && h.externalId === 'snap-A')!;
  assert.equal(hitA.missCount, 0);

  // 3 consecutive snapshot ingests missing itemA
  for (let i = 1; i <= 3; i += 1) {
    await ingestListingsForTask(testUid, task, [itemB], {
      snapshot: true,
      missThreshold: 3,
      sendNotifications: true,
      evaluator: mockEvaluator,
      notifier: mockNotifier,
    });
  }

  hits = await listUserMonitorHits(testUid, 20);
  hitA = hits.find((h) => h.taskId === task.id && h.externalId === 'snap-A')!;
  assert.equal(hitA.missCount, 3);
  assert.equal(hitA.lastEvent, 'delisted');
  assert.match(hitA.aiTip || '', /疑似下架/);
  // Suspected delisting must NOT trigger outbound notification
  assert.equal(delistedNotifies, 0);

  // 4th ingest with itemA present -> transitions to relisted & resets missCount
  const rReturn = await ingestListingsForTask(testUid, task, [itemA, itemB], {
    snapshot: true,
    sendNotifications: true,
    evaluator: mockEvaluator,
    notifier: mockNotifier,
  });
  const returnedA = rReturn.hits.find((h) => h.externalId === 'snap-A')!;
  assert.equal(returnedA.lastEvent, 'relisted');
  assert.equal(returnedA.missCount, 0);
});

test('async ingest job processes 50 items to done and retries failures 3 times', async (t) => {
  if (!dbAvailable) return t.skip('PostgreSQL env not available');

  const task = await createUserMonitorTask(testUid, {
    name: '异步队列测试任务',
    keyword: 'Cursor',
    category: 'FastGPT',
    maxPrice: 200,
    excludeKeywords: [],
    aiCriteria: '远程配置',
    autoImportScore: 0,
    intervalMinutes: 30,
    enabled: true,
  });

  const fiftyItems = Array.from({ length: 50 }, (_, idx) => ({
    externalId: `async-item-${idx + 1}`,
    title: `Cursor 环境配置服务 #${idx + 1}`,
    price: 50 + (idx % 10),
    sellerName: `卖家${idx + 1}`,
  }));

  const job = await createMonitorIngestJob(testUid, task.id, fiftyItems, {
    runAi: true,
    sendNotifications: false,
    snapshot: false,
    source: 'webhook',
  });
  assert.equal(job.status, 'queued');
  assert.equal(job.itemCount, 50);

  const okEvaluator: MonitorEvaluatorFn = async () => ({
    score: 80,
    verdict: 'recommended',
    reason: '异步队列研判通过',
    tip: '正常',
  });

  const worked = await runOneIngestWorkerStep({
    evaluator: okEvaluator,
    notifier: async () => 0,
  });
  assert.equal(worked, true);

  const completed = await getMonitorIngestJobById(testUid, job.id);
  assert.ok(completed);
  assert.equal(completed.status, 'done');
  assert.equal(completed.result?.processed, 50);
  assert.equal(completed.result?.recommended, 50);

  // Failure retry test: fail 3 attempts -> status becomes failed
  const failingJob = await createMonitorIngestJob(
    testUid,
    task.id,
    [
      {
        externalId: 'async-fail-001',
        title: 'Cursor 失败重试测试',
        price: 66,
        sellerName: '卖家F',
      },
    ],
    { runAi: true, sendNotifications: false, snapshot: false, source: 'webhook' }
  );

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const didRun = await runOneIngestWorkerStep({
      processJob: async () => {
        throw new Error('模拟上游致命异常');
      },
    });
    assert.equal(didRun, true);
  }

  const failed = await getMonitorIngestJobById(testUid, failingJob.id);
  assert.ok(failed);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 3);
  assert.match(failed.error || '', /模拟上游致命异常/);
});
