import type {
  CompetitorItem,
  MonitorHit,
  MonitorHitEventType,
  MonitorHitPriceSource,
  MonitorIngestItemInput,
  MonitorIngestResult,
  MonitorTask,
  Platform,
  PlaywrightCapabilityStatus,
  PriceAlertEvent,
} from '../src/types.ts';
import {
  addUserPriceSnapshot,
  createUserItem,
  getActiveThirdPartyAiConfig,
} from '../src/db/repository.ts';
import {
  findExistingMonitorHit,
  findMatchingCompetitorItem,
  getActiveDecryptedMonitorAccount,
  listAllEnabledMonitorTasks,
  processSnapshotMissingHits,
  recordMonitorHitPrice,
  updateUserMonitorTask,
  upsertMonitorHit,
} from '../src/db/monitorRepository.ts';
import { evaluateMonitorListing } from './monitorAi.ts';
import { dispatchUserNotifications, type OutboundNotificationPayload } from './notifier.ts';
import {
  buildExternalId,
  checkHardRules,
  classifyHitChange,
  inferFreeShippingFromText,
} from './monitorRules.ts';

// Single-instance in-memory sliding window rate limiter for external webhook ingest.
// Note: for multi-instance deployments, migrate this state to PostgreSQL or Redis.
const ingestRequestRateMap = new Map<string, number[]>();
const ingestItemRateMap = new Map<string, Array<{ ts: number; count: number }>>();

export function getIngestLimits() {
  const maxItemsPerRequest = Math.max(
    1,
    Number(process.env.INGEST_MAX_ITEMS_PER_REQUEST) || 200
  );
  const maxRequestsPer5Min = Math.max(
    1,
    Number(process.env.INGEST_RATE_LIMIT_PER_5MIN) || 300
  );
  const maxItemsPer5Min = Math.max(1, Number(process.env.INGEST_ITEMS_PER_5MIN) || 3000);
  return { maxItemsPerRequest, maxRequestsPer5Min, maxItemsPer5Min };
}

export function checkWebhookIngestRateLimit(
  tokenKey: string,
  incomingItemCount = 1
): { allowed: boolean; reason?: string } {
  const { maxRequestsPer5Min, maxItemsPer5Min } = getIngestLimits();
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;

  const recentReqs = (ingestRequestRateMap.get(tokenKey) || []).filter((ts) => now - ts < windowMs);
  if (recentReqs.length >= maxRequestsPer5Min) {
    ingestRequestRateMap.set(tokenKey, recentReqs);
    return {
      allowed: false,
      reason: `请求频率过高，请稍后重试（每 5 分钟最多 ${maxRequestsPer5Min} 次请求）`,
    };
  }

  const recentItems = (ingestItemRateMap.get(tokenKey) || []).filter(
    (entry) => now - entry.ts < windowMs
  );
  const itemSum = recentItems.reduce((acc, e) => acc + e.count, 0);
  if (itemSum + incomingItemCount > maxItemsPer5Min) {
    ingestItemRateMap.set(tokenKey, recentItems);
    return {
      allowed: false,
      reason: `5 分钟内累计入库商品条数超出软上限（${maxItemsPer5Min} 条），请降低推送频率`,
    };
  }

  recentReqs.push(now);
  ingestRequestRateMap.set(tokenKey, recentReqs);
  recentItems.push({ ts: now, count: Math.max(1, incomingItemCount) });
  ingestItemRateMap.set(tokenKey, recentItems);
  return { allowed: true };
}

let cachedPlaywrightModule: unknown | null | undefined = undefined;

async function tryLoadPlaywright(): Promise<unknown | null> {
  if (cachedPlaywrightModule !== undefined) return cachedPlaywrightModule;
  try {
    const modName = 'playwright';
    const mod = await import(/* @vite-ignore */ modName);
    cachedPlaywrightModule = mod;
    return mod;
  } catch {
    cachedPlaywrightModule = null;
    return null;
  }
}

export async function getPlaywrightCapability(): Promise<PlaywrightCapabilityStatus> {
  const enabledByEnv = process.env.ENABLE_PLAYWRIGHT_MONITOR === 'true';
  const pw = await tryLoadPlaywright();
  const playwrightInstalled = Boolean(pw);
  const ready = enabledByEnv && playwrightInstalled;

  if (ready) {
    return {
      enabledByEnv,
      playwrightInstalled,
      ready: true,
      message: '服务端 Playwright 无头浏览器巡检已就绪，可执行定时自动抓取与手动立即巡检。',
    };
  }
  if (!enabledByEnv) {
    return {
      enabledByEnv,
      playwrightInstalled,
      ready: false,
      message:
        '当前处于轻量化云端模式（未开启服务端 Chromium 爬虫）：可直接使用「专属入库 Webhook + 本地采集脚本/油猴插件」或「AI 过滤实测」零风控运行；在自建国内服务器安装 Playwright 并设置 ENABLE_PLAYWRIGHT_MONITOR=true 后可开启服务端全自动巡检。',
    };
  }
  return {
    enabledByEnv,
    playwrightInstalled: false,
    ready: false,
    message:
      '已检测到 ENABLE_PLAYWRIGHT_MONITOR=true，但当前宿主机尚未安装 playwright 与 Chromium 依赖（请参考 DEPLOY_CN.md 执行 npx playwright install chromium）。',
  };
}

export type MonitorEvaluatorFn = (
  task: MonitorTask,
  listing: MonitorIngestItemInput,
  warnings: string[]
) => Promise<{
  score: number;
  verdict: 'recommended' | 'filtered';
  reason: string;
  tip: string;
}>;

export type MonitorNotifierFn = (
  userUid: string,
  eventType: 'price_drop' | 'monitor_hit' | 'hit_price_down' | 'hit_delisted',
  payload: OutboundNotificationPayload
) => Promise<number>;

export interface IngestListingsOptions {
  runAi?: boolean;
  sendNotifications?: boolean;
  snapshot?: boolean;
  source?: MonitorHitPriceSource;
  missThreshold?: number;
  skipTaskSummaryUpdate?: boolean;
  evaluator?: MonitorEvaluatorFn;
  notifier?: MonitorNotifierFn;
}

function prefixWarnings(reason: string, warnings: string[]): string {
  if (!warnings.length) return reason;
  const tag = `【${warnings.join('；')}】`;
  return reason.startsWith(tag) ? reason : `${tag}${reason}`;
}

export async function ingestListingsForTask(
  userUid: string,
  task: MonitorTask,
  listings: MonitorIngestItemInput[],
  options?: IngestListingsOptions
): Promise<MonitorIngestResult> {
  const runAi = options?.runAi !== false;
  const sendNotifications = options?.sendNotifications !== false;
  const source: MonitorHitPriceSource = options?.source || 'webhook';
  const missThreshold = Math.max(
    1,
    options?.missThreshold || Number(process.env.MONITOR_MISS_THRESHOLD) || 3
  );
  const notifier: MonitorNotifierFn = options?.notifier || dispatchUserNotifications;

  let cachedThirdParty: Awaited<ReturnType<typeof getActiveThirdPartyAiConfig>> | undefined;
  const getThirdPartyOnce = async () => {
    if (cachedThirdParty === undefined) {
      cachedThirdParty = await getActiveThirdPartyAiConfig(userUid);
    }
    return cachedThirdParty;
  };

  const hits: MonitorHit[] = [];
  const priceUpdatedItems: CompetitorItem[] = [];
  const autoImportedItems: CompetitorItem[] = [];
  const triggeredAlerts: PriceAlertEvent[] = [];
  const seenExternalIds = new Set<string>();

  let recommended = 0;
  let filtered = 0;
  let newCount = 0;
  let priceChanged = 0;
  let delistedCount = 0;
  let skippedAiCount = 0;
  let notificationsSent = 0;

  for (const rawItem of listings) {
    const title = String(rawItem.title || '').trim();
    const price = Number(rawItem.price);
    if (!title || !Number.isFinite(price) || price <= 0) continue;

    const platform: Platform = rawItem.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu';
    const sellerName = String(rawItem.sellerName || '').trim() || '未知卖家';
    const sourceUrl = String(rawItem.sourceUrl || '').trim();
    const description = String(rawItem.description || '').trim();
    const externalId = buildExternalId(rawItem);
    seenExternalIds.add(externalId);

    // 1. Check if already tracked in the user's Competitor Radar -> auto price tracking!
    const existingMatch = await findMatchingCompetitorItem(userUid, {
      sourceUrl,
      title,
      sellerName,
    });

    if (existingMatch) {
      let linkedAlert: PriceAlertEvent | null = null;
      const existingHit = await findExistingMonitorHit(userUid, task.id, externalId);
      const changed = Math.abs(existingMatch.currentPrice - price) >= 0.01;
      let event: MonitorHitEventType | 'none' = existingHit ? 'none' : 'new';

      if (changed) {
        event = price < existingMatch.currentPrice ? 'price_down' : 'price_up';
        priceChanged += 1;
        const snap = await addUserPriceSnapshot(
          userUid,
          existingMatch.id,
          price,
          `自动盯盘更新（${task.name}）`,
          'monitor'
        );
        if (snap) {
          priceUpdatedItems.push(snap.item);
          if (snap.triggeredAlert) {
            linkedAlert = snap.triggeredAlert;
            triggeredAlerts.push(snap.triggeredAlert);
            if (sendNotifications) {
              const sent = await notifier(userUid, 'price_drop', {
                event: 'price_drop',
                title: `竞品降价预警 · ¥${snap.triggeredAlert.previousPrice} → ¥${snap.triggeredAlert.newPrice}`,
                summary: snap.triggeredAlert.itemTitle,
                details: [
                  `平台：${platform === 'xiaohongshu' ? '小红书' : '闲鱼'}`,
                  `触发原因：${snap.triggeredAlert.reason}`,
                  `目标提醒价：¥${snap.triggeredAlert.targetPrice}`,
                  `监控任务：${task.name}`,
                ],
                linkUrl: sourceUrl || undefined,
              });
              notificationsSent += sent;
            }
          }
        }
      }

      if (!existingHit) newCount += 1;
      skippedAiCount += 1;

      const hit = await upsertMonitorHit(userUid, {
        taskId: task.id,
        externalId,
        platform,
        title,
        sellerName,
        price,
        originalPrice: rawItem.originalPrice,
        previousPrice: changed ? existingMatch.currentPrice : existingHit?.previousPrice ?? null,
        region: rawItem.region,
        salesSignal: rawItem.salesSignal,
        sourceUrl,
        description,
        aiScore: 95,
        aiVerdict: 'recommended',
        aiReason: linkedAlert
          ? `已监控竞品触发降价：¥${linkedAlert.previousPrice} → ¥${price}`
          : changed
            ? `已监控竞品自动追价：¥${existingMatch.currentPrice} → ¥${price}`
            : '已监控竞品价格无变化（已跳过重复入库）',
        aiTip: '已自动同步至「价格雷达总览」趋势曲线',
        status: 'price_updated',
        linkedItemId: existingMatch.id,
        lastEvent: event === 'none' ? existingHit?.lastEvent || 'new' : event,
        updateEventTimestamp: event !== 'none',
        missCount: 0,
        criteriaVersion: task.criteriaVersion,
      });

      if (!existingHit || changed) {
        await recordMonitorHitPrice(userUid, hit.id, price, source);
      }

      hits.push({ ...hit, taskName: task.name });
      recommended += 1;
      continue;
    }

    // 2. Check if already seen in monitor_hits -> skip AI when unchanged / already evaluated!
    const existingHit = await findExistingMonitorHit(userUid, task.id, externalId);
    const change = classifyHitChange(existingHit, rawItem, {
      taskCriteriaVersion: task.criteriaVersion,
    });

    if (change.event === 'new') newCount += 1;
    if (change.event === 'price_down' || change.event === 'price_up') priceChanged += 1;
    if (change.event === 'delisted') delistedCount += 1;

    if (existingHit && !change.shouldReevaluateAi) {
      skippedAiCount += 1;

      const updatedHit = await upsertMonitorHit(userUid, {
        taskId: task.id,
        externalId,
        platform,
        title,
        sellerName,
        price,
        originalPrice: rawItem.originalPrice ?? existingHit.originalPrice,
        previousPrice:
          change.previousPrice !== undefined ? change.previousPrice : existingHit.previousPrice ?? null,
        region: rawItem.region || existingHit.region,
        salesSignal: rawItem.salesSignal || existingHit.salesSignal,
        sourceUrl: sourceUrl || existingHit.sourceUrl,
        description: description || existingHit.description,
        aiScore: existingHit.aiScore,
        aiVerdict: existingHit.aiVerdict,
        aiReason: existingHit.aiReason,
        aiTip: existingHit.aiTip,
        status: existingHit.status,
        linkedItemId: existingHit.linkedItemId ?? null,
        lastEvent: change.event === 'none' ? existingHit.lastEvent : change.event,
        updateEventTimestamp: change.event !== 'none',
        missCount: change.event === 'delisted' ? existingHit.missCount : 0,
        criteriaVersion: existingHit.criteriaVersion,
      });

      if (change.recordPrice) {
        await recordMonitorHitPrice(userUid, updatedHit.id, price, source);
      }

      if (sendNotifications && change.shouldNotifyDrop && change.previousPrice !== undefined) {
        const sent = await notifier(userUid, 'hit_price_down', {
          event: 'hit_price_down',
          title: `盯盘商品降价 · ¥${change.previousPrice} → ¥${price}（降 ${change.priceDropPercent}%）`,
          summary: title,
          details: [
            `任务：${task.name}`,
            `卖家：${sellerName}${rawItem.region ? ` · ${rawItem.region}` : ''}`,
            `降幅：直降 ¥${change.priceDropAmount}（${change.priceDropPercent}%）`,
            `历史 AI 评分：${existingHit.aiScore} 分`,
          ],
          linkUrl: sourceUrl || existingHit.sourceUrl || undefined,
        });
        notificationsSent += sent;
      } else if (sendNotifications && change.shouldNotifyDelisted) {
        const sent = await notifier(userUid, 'hit_delisted', {
          event: 'hit_delisted',
          title: `盯盘商品已下架/售出 · ¥${price}`,
          summary: title,
          details: [
            `任务：${task.name}`,
            `卖家：${sellerName}`,
            `状态：${rawItem.status === 'sold' ? '已卖出' : '已下架'}`,
          ],
          linkUrl: sourceUrl || existingHit.sourceUrl || undefined,
        });
        notificationsSent += sent;
      }

      hits.push({ ...updatedHit, taskName: task.name });
      if (updatedHit.aiVerdict === 'recommended') recommended += 1;
      else filtered += 1;
      continue;
    }

    // 3. New listing OR re-evaluation needed (criteriaVersion changed / previously filtered item dropped in price)
    const hardCheck = checkHardRules(task, rawItem);
    let aiScore = 0;
    let aiVerdict: 'recommended' | 'filtered' = 'filtered';
    let aiReason = '';
    let aiTip = '';

    if (!hardCheck.passed) {
      aiScore = 15;
      aiVerdict = 'filtered';
      aiReason = hardCheck.reason || '未通过硬规则过滤';
      aiTip = '可在监控任务中调整价格上下限或排除词';
    } else if (runAi) {
      try {
        const evalRes = options?.evaluator
          ? await options.evaluator(task, rawItem, hardCheck.warnings)
          : await evaluateMonitorListing(task, rawItem, await getThirdPartyOnce(), hardCheck.warnings);
        aiScore = evalRes.score;
        aiVerdict = evalRes.verdict;
        aiReason = prefixWarnings(evalRes.reason, hardCheck.warnings);
        aiTip = evalRes.tip;
      } catch (err) {
        aiScore = 60;
        aiVerdict = 'recommended';
        aiReason = prefixWarnings(
          `硬规则已通过（AI 评审暂不可用：${(err as Error).message.slice(0, 48)}）`,
          hardCheck.warnings
        );
        aiTip = '建议人工复核后再决定是否收入竞品库';
      }
    } else {
      aiScore = 72;
      aiVerdict = 'recommended';
      aiReason = prefixWarnings('符合价格带与排除词硬规则', hardCheck.warnings);
      aiTip = '点击「收入价格雷达」即可持续追踪价格曲线';
    }

    let finalStatus: 'new' | 'imported' = existingHit?.status === 'imported' ? 'imported' : 'new';
    let linkedItemId: string | null = existingHit?.linkedItemId ?? null;

    // 4. Auto-import into competitor radar if score exceeds task.autoImportScore and not already linked/ignored
    if (
      aiVerdict === 'recommended' &&
      task.autoImportScore >= 60 &&
      aiScore >= task.autoImportScore &&
      !linkedItemId &&
      existingHit?.status !== 'ignored'
    ) {
      const targetPrice = Math.max(10, Math.round(price * 0.85));
      const created = await createUserItem(userUid, {
        platform,
        title,
        sellerName,
        category: task.category,
        sourceUrl,
        currentPrice: price,
        originalPrice: rawItem.originalPrice,
        salesSignal: rawItem.salesSignal,
        serviceTiers: [{ name: '基础报价', price, scope: description.slice(0, 120) || title }],
        description,
        alertConfig: {
          enabled: true,
          targetPrice,
          dropPercentThreshold: 15,
        },
        source: 'monitor',
        initialNote: `自动盯盘高分入库（${task.name} · AI ${aiScore}分）`,
      });
      autoImportedItems.push(created.item);
      if (created.triggeredAlert) {
        triggeredAlerts.push(created.triggeredAlert);
      }
      finalStatus = 'imported';
      linkedItemId = created.item.id;
    }

    const savedHit = await upsertMonitorHit(userUid, {
      taskId: task.id,
      externalId,
      platform,
      title,
      sellerName,
      price,
      originalPrice: rawItem.originalPrice,
      previousPrice:
        change.previousPrice !== undefined ? change.previousPrice : existingHit?.previousPrice ?? null,
      region: rawItem.region,
      salesSignal: rawItem.salesSignal,
      sourceUrl,
      description,
      aiScore,
      aiVerdict,
      aiReason,
      aiTip,
      status: finalStatus,
      linkedItemId,
      lastEvent: change.event === 'none' ? existingHit?.lastEvent || 'new' : change.event,
      updateEventTimestamp: !existingHit || change.event !== 'none',
      missCount: 0,
      criteriaVersion: task.criteriaVersion,
    });

    if (change.recordPrice) {
      await recordMonitorHitPrice(userUid, savedHit.id, price, source);
    }

    hits.push({ ...savedHit, taskName: task.name });

    if (aiVerdict === 'recommended') {
      recommended += 1;
      if (sendNotifications && savedHit.status !== 'ignored') {
        const isDropPromotion = change.event === 'price_down' && change.previousPrice !== undefined;
        const sent = await notifier(userUid, isDropPromotion ? 'hit_price_down' : 'monitor_hit', {
          event: isDropPromotion ? 'hit_price_down' : 'monitor_hit',
          title: isDropPromotion
            ? `降价进入目标带（AI ${aiScore}分）· ¥${change.previousPrice} → ¥${price}`
            : `闲鱼盯盘命中（AI ${aiScore}分）· ¥${price}`,
          summary: title,
          details: [
            `任务：${task.name}`,
            `卖家：${sellerName}${rawItem.region ? ` · ${rawItem.region}` : ''}`,
            ...(rawItem.salesSignal ? [`热度：${rawItem.salesSignal}`] : []),
            `AI 判断：${aiReason}`,
            ...(aiTip ? [`建议：${aiTip}`] : []),
          ],
          linkUrl: sourceUrl || undefined,
        });
        notificationsSent += sent;
      }
    } else {
      filtered += 1;
    }
  }

  // 5. Snapshot suspected-delisting tracking (only when caller declares snapshot: true; no notification)
  if (options?.snapshot) {
    const suspected = await processSnapshotMissingHits(
      userUid,
      task.id,
      seenExternalIds,
      missThreshold
    );
    delistedCount += suspected;
  }

  if (!options?.skipTaskSummaryUpdate) {
    const summary = `处理 ${hits.length} 条 · 推荐 ${recommended} · 过滤 ${filtered}${
      priceChanged > 0 ? ` · 改价 ${priceChanged}` : ''
    }${skippedAiCount > 0 ? ` · 跳过AI ${skippedAiCount}` : ''}`;
    await updateUserMonitorTask(userUid, task.id, {
      lastRunAt: new Date(),
      lastRunSummary: summary,
    });
  }

  return {
    processed: hits.length,
    recommended,
    filtered,
    newCount,
    priceChanged,
    delistedCount,
    skippedAiCount,
    priceUpdatedItems,
    autoImportedItems,
    triggeredAlerts,
    hits,
    notificationsSent,
  };
}

function parseCookieHeaderOrJson(raw: string): Array<{
  name: string;
  value: string;
  domain: string;
  path: string;
}> {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    const arr = JSON.parse(trimmed) as Array<Record<string, unknown>>;
    return arr
      .filter((c) => c && typeof c.name === 'string' && typeof c.value === 'string')
      .map((c) => ({
        name: String(c.name),
        value: String(c.value),
        domain: String(c.domain || '.goofish.com'),
        path: String(c.path || '/'),
      }));
  }
  return trimmed
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((pair) => {
      const eqIdx = pair.indexOf('=');
      if (eqIdx <= 0) return null;
      return {
        name: pair.slice(0, eqIdx).trim(),
        value: pair.slice(eqIdx + 1).trim(),
        domain: '.goofish.com',
        path: '/',
      };
    })
    .filter((c): c is { name: string; value: string; domain: string; path: string } => Boolean(c));
}

export async function runPlaywrightTaskCrawl(
  userUid: string,
  task: MonitorTask
): Promise<{
  ok: boolean;
  message: string;
  ingestResult?: MonitorIngestResult;
}> {
  const cap = await getPlaywrightCapability();
  if (!cap.ready) {
    return {
      ok: false,
      message: cap.message,
    };
  }

  const account = await getActiveDecryptedMonitorAccount(userUid);
  if (!account) {
    return {
      ok: false,
      message: '请先在「凭据与采集接入」中添加至少 1 个闲鱼登录 Cookie 后再执行服务端自动巡检。',
    };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pw = (await tryLoadPlaywright()) as any;
  let browser: any = null;
  try {
    const launchOpts: Record<string, unknown> = { headless: true };
    if (account.proxyUrl) {
      launchOpts.proxy = { server: account.proxyUrl };
    }
    browser = await pw.chromium.launch(launchOpts);
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      viewport: { width: 1366, height: 900 },
    });

    const cookies = parseCookieHeaderOrJson(account.cookieRaw);
    if (cookies.length > 0) {
      await context.addCookies(cookies);
    }

    const page = await context.newPage();
    const searchUrl = `https://www.goofish.com/search?q=${encodeURIComponent(task.keyword)}`;
    await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);

    const rawExtracted = (await page.evaluate(() => {
      const anchors = Array.from(
        document.querySelectorAll('a[href*="item?id="], a[href*="goofish.com/item"]')
      );
      const seen = new Set<string>();
      const results: Array<{
        title: string;
        price: number;
        sellerName: string;
        sourceUrl: string;
        salesSignal: string;
        region: string;
        rawText: string;
      }> = [];

      for (const a of anchors) {
        const href = (a as HTMLAnchorElement).href || '';
        if (!href || seen.has(href)) continue;
        seen.add(href);
        const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
        const priceMatch = text.match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);
        if (!priceMatch) continue;
        const price = Number(priceMatch[1]);
        if (!Number.isFinite(price) || price <= 0) continue;
        const wantMatch = text.match(/(\d+\s*人想要)/);
        results.push({
          title: text.slice(0, 80),
          price,
          sellerName: '闲鱼卖家',
          sourceUrl: href,
          salesSignal: wantMatch ? wantMatch[1] : '',
          region: '',
          rawText: text.slice(0, 400),
        });
        if (results.length >= 20) break;
      }
      return results;
    })) as Array<MonitorIngestItemInput & { rawText?: string }>;

    const extracted: MonitorIngestItemInput[] = rawExtracted.map((item) => ({
      title: item.title,
      price: item.price,
      sellerName: item.sellerName,
      sourceUrl: item.sourceUrl,
      salesSignal: item.salesSignal,
      region: item.region,
      freeShipping: inferFreeShippingFromText(item.rawText || item.title),
    }));

    if (!extracted.length) {
      await updateUserMonitorTask(userUid, task.id, {
        lastRunAt: new Date(),
        lastRunSummary: '未解析到商品（可能需要更新闲鱼 Cookie 或处理滑块验证）',
      });
      return {
        ok: false,
        message:
          '未从闲鱼搜索页解析到商品卡片，可能是 Cookie 已过期或触发滑块验证，请更新 Cookie 或改用本地浏览器油猴脚本推送。',
      };
    }

    const ingestResult = await ingestListingsForTask(userUid, task, extracted, {
      runAi: true,
      sendNotifications: true,
      snapshot: false, // First-page search results are incomplete snapshots
      source: 'playwright',
    });
    return {
      ok: true,
      message: `巡检完成：捕获 ${ingestResult.processed} 条，AI 推荐 ${ingestResult.recommended} 条`,
      ingestResult,
    };
  } catch (err) {
    const msg = (err as Error)?.message || 'Playwright 巡检执行失败';
    await updateUserMonitorTask(userUid, task.id, {
      lastRunAt: new Date(),
      lastRunSummary: `巡检异常：${msg.slice(0, 80)}`,
    }).catch(() => {});
    return { ok: false, message: msg };
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

let schedulerStarted = false;
let schedulerRunning = false;

export function startMonitorScheduler(): void {
  if (schedulerStarted || process.env.ENABLE_PLAYWRIGHT_MONITOR !== 'true') {
    return;
  }
  schedulerStarted = true;
  setInterval(async () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    try {
      const cap = await getPlaywrightCapability();
      if (!cap.ready) return;
      const enabledTasks = await listAllEnabledMonitorTasks();
      const now = Date.now();
      for (const { userUid, task } of enabledTasks) {
        const lastMs = task.lastRunAt ? new Date(task.lastRunAt).getTime() : 0;
        if (now - lastMs >= task.intervalMinutes * 60 * 1000) {
          await runPlaywrightTaskCrawl(userUid, task).catch((err) => {
            console.error('[monitorScheduler]', task.id, (err as Error).message);
          });
        }
      }
    } catch (err) {
      console.error('[monitorScheduler loop error]', (err as Error).message);
    } finally {
      schedulerRunning = false;
    }
  }, 60 * 1000);
}
