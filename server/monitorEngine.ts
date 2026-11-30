import crypto from 'crypto';
import type {
  CompetitorItem,
  MonitorHit,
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
  findMatchingCompetitorItem,
  getActiveDecryptedMonitorAccount,
  listAllEnabledMonitorTasks,
  updateUserMonitorTask,
  upsertMonitorHit,
} from '../src/db/monitorRepository.ts';
import { evaluateMonitorListing } from './monitorAi.ts';
import { dispatchUserNotifications } from './notifier.ts';

// Per-token sliding window rate limiter for external webhook ingest (max 60 calls / 5 min)
const ingestRateMap = new Map<string, number[]>();

export function checkWebhookIngestRateLimit(tokenKey: string): boolean {
  const now = Date.now();
  const windowMs = 5 * 60 * 1000;
  const recent = (ingestRateMap.get(tokenKey) || []).filter((ts) => now - ts < windowMs);
  if (recent.length >= 60) {
    ingestRateMap.set(tokenKey, recent);
    return false;
  }
  recent.push(now);
  ingestRateMap.set(tokenKey, recent);
  return true;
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

function buildExternalId(listing: MonitorIngestItemInput): string {
  if (listing.externalId && listing.externalId.trim()) {
    return listing.externalId.trim().slice(0, 120);
  }
  if (listing.sourceUrl && listing.sourceUrl.trim()) {
    const idMatch = listing.sourceUrl.match(/[?&]id=(\d+)/i);
    if (idMatch?.[1]) return `xy-${idMatch[1]}`;
    return crypto.createHash('sha1').update(listing.sourceUrl.trim()).digest('hex').slice(0, 20);
  }
  const basis = `${listing.title.trim()}|${(listing.sellerName || '').trim()}`;
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 20);
}

function checkHardRules(
  task: MonitorTask,
  listing: MonitorIngestItemInput
): { passed: boolean; reason?: string } {
  if (task.minPrice !== undefined && listing.price < task.minPrice) {
    return {
      passed: false,
      reason: `标价 ¥${listing.price} 低于任务下限 ¥${task.minPrice}（疑似引流/定金价）`,
    };
  }
  if (task.maxPrice !== undefined && listing.price > task.maxPrice) {
    return {
      passed: false,
      reason: `标价 ¥${listing.price} 超出任务预算上限 ¥${task.maxPrice}`,
    };
  }

  const combinedText = `${listing.title} ${listing.description || ''}`.toLowerCase();
  for (const kw of task.excludeKeywords) {
    const clean = kw.trim().toLowerCase();
    if (clean && combinedText.includes(clean)) {
      return {
        passed: false,
        reason: `命中排除词「${kw}」已自动过滤`,
      };
    }
  }

  if (task.region && task.region.trim()) {
    const targetRegion = task.region.trim().toLowerCase();
    const itemRegion = (listing.region || '').trim().toLowerCase();
    if (itemRegion && !itemRegion.includes(targetRegion)) {
      return {
        passed: false,
        reason: `商品地区「${listing.region}」不在目标区域「${task.region}」内`,
      };
    }
  }

  if (task.freeShippingOnly && listing.freeShipping === false) {
    return {
      passed: false,
      reason: '该商品未包邮，不符合任务「仅看包邮」条件',
    };
  }

  return { passed: true };
}

export async function ingestListingsForTask(
  userUid: string,
  task: MonitorTask,
  listings: MonitorIngestItemInput[],
  options?: { runAi?: boolean; sendNotifications?: boolean }
): Promise<MonitorIngestResult> {
  const runAi = options?.runAi !== false;
  const sendNotifications = options?.sendNotifications !== false;
  const activeThirdParty = runAi ? await getActiveThirdPartyAiConfig(userUid) : null;

  const hits: MonitorHit[] = [];
  const priceUpdatedItems: CompetitorItem[] = [];
  const autoImportedItems: CompetitorItem[] = [];
  const triggeredAlerts: PriceAlertEvent[] = [];
  let recommended = 0;
  let filtered = 0;
  let notificationsSent = 0;

  const limitedListings = listings.slice(0, 20);

  for (const rawItem of limitedListings) {
    const title = String(rawItem.title || '').trim();
    const price = Number(rawItem.price);
    if (!title || !Number.isFinite(price) || price <= 0) continue;

    const platform: Platform = rawItem.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu';
    const sellerName = String(rawItem.sellerName || '').trim() || '未知卖家';
    const sourceUrl = String(rawItem.sourceUrl || '').trim();
    const description = String(rawItem.description || '').trim();
    const externalId = buildExternalId(rawItem);

    // 1. Check if this item is already tracked in the user's Competitor Radar -> auto price tracking!
    const existingMatch = await findMatchingCompetitorItem(userUid, {
      sourceUrl,
      title,
      sellerName,
    });

    if (existingMatch) {
      let linkedAlert: PriceAlertEvent | null = null;
      if (Math.abs(existingMatch.currentPrice - price) >= 0.01) {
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
              const sent = await dispatchUserNotifications(userUid, 'price_drop', {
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

      const hit = await upsertMonitorHit(userUid, {
        taskId: task.id,
        externalId,
        platform,
        title,
        sellerName,
        price,
        originalPrice: rawItem.originalPrice,
        region: rawItem.region,
        salesSignal: rawItem.salesSignal,
        sourceUrl,
        description,
        aiScore: 95,
        aiVerdict: 'recommended',
        aiReason: linkedAlert
          ? `已监控竞品触发降价：¥${linkedAlert.previousPrice} → ¥${price}`
          : existingMatch.currentPrice === price
            ? '已监控竞品价格无变化（已跳过重复入库）'
            : `已监控竞品自动追价：¥${existingMatch.currentPrice} → ¥${price}`,
        aiTip: '已自动同步至「价格雷达总览」趋势曲线',
        status: 'price_updated',
        linkedItemId: existingMatch.id,
      });
      hits.push({ ...hit, taskName: task.name });
      recommended += 1;
      continue;
    }

    // 2. Hard-rule filtering (zero AI cost for obvious mismatches)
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
        const evalRes = await evaluateMonitorListing(task, rawItem, activeThirdParty);
        aiScore = evalRes.score;
        aiVerdict = evalRes.verdict;
        aiReason = evalRes.reason;
        aiTip = evalRes.tip;
      } catch (err) {
        // Fallback transparently when AI is temporarily unreachable: mark pending-like low-confidence pass
        aiScore = 60;
        aiVerdict = 'recommended';
        aiReason = `硬规则已通过（AI 评审暂不可用：${(err as Error).message.slice(0, 48)}）`;
        aiTip = '建议人工复核后再决定是否收入竞品库';
      }
    } else {
      aiScore = 72;
      aiVerdict = 'recommended';
      aiReason = '符合价格带与排除词硬规则';
      aiTip = '点击「收入价格雷达」即可持续追踪价格曲线';
    }

    let finalStatus: 'new' | 'imported' = 'new';
    let linkedItemId: string | null = null;

    // 3. Auto-import into competitor radar if score exceeds task.autoImportScore
    if (
      aiVerdict === 'recommended' &&
      task.autoImportScore >= 60 &&
      aiScore >= task.autoImportScore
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
        source: 'ai_capture',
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
    });
    hits.push({ ...savedHit, taskName: task.name });

    if (aiVerdict === 'recommended') {
      recommended += 1;
      if (sendNotifications) {
        const sent = await dispatchUserNotifications(userUid, 'monitor_hit', {
          event: 'monitor_hit',
          title: `闲鱼盯盘命中（AI ${aiScore}分）· ¥${price}`,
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

  const summary = `处理 ${hits.length} 条 · AI 推荐 ${recommended} · 过滤 ${filtered}${
    priceUpdatedItems.length > 0 ? ` · 自动追价 ${priceUpdatedItems.length}` : ''
  }`;
  await updateUserMonitorTask(userUid, task.id, {
    lastRunAt: new Date(),
    lastRunSummary: summary,
  });

  return {
    processed: hits.length,
    recommended,
    filtered,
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

    const extracted = (await page.evaluate(() => {
      const anchors = Array.from(document.querySelectorAll('a[href*="item?id="], a[href*="goofish.com/item"]'));
      const seen = new Set<string>();
      const results: Array<{
        title: string;
        price: number;
        sellerName: string;
        sourceUrl: string;
        salesSignal: string;
        region: string;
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
        });
        if (results.length >= 12) break;
      }
      return results;
    })) as MonitorIngestItemInput[];

    if (!extracted.length) {
      await updateUserMonitorTask(userUid, task.id, {
        lastRunAt: new Date(),
        lastRunSummary: '未解析到商品（可能需要更新闲鱼 Cookie 或处理滑块验证）',
      });
      return {
        ok: false,
        message: '未从闲鱼搜索页解析到商品卡片，可能是 Cookie 已过期或触发滑块验证，请更新 Cookie 或改用本地浏览器油猴脚本推送。',
      };
    }

    const ingestResult = await ingestListingsForTask(userUid, task, extracted, {
      runAi: true,
      sendNotifications: true,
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
