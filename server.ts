import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import type {
  MonitorIngestItemInput,
  MyListingDraft,
  NotificationChannelType,
  StoreData,
} from './src/types.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  addUserPriceSnapshot,
  clearUserSeedData,
  createUserItem,
  deleteUserAiConfig,
  deleteUserAlert,
  deleteUserDraft,
  deleteUserItem,
  getActiveThirdPartyAiConfig,
  getUserAiConfig,
  getUserAiEncryptedKey,
  getUserItemById,
  getUserStore,
  importUserStore,
  markAllUserAlertsRead,
  markUserAlertRead,
  updateUserItem,
  upsertUserAiConfig,
  upsertUserDraft,
} from './src/db/repository.ts';
import {
  createMonitorIngestJob,
  createUserMonitorAccount,
  createUserMonitorTask,
  createUserNotificationChannel,
  deleteUserMonitorAccount,
  deleteUserMonitorHit,
  deleteUserMonitorTask,
  deleteUserNotificationChannel,
  getDecryptedNotificationChannelById,
  getMonitorIngestJobById,
  getUserMonitorHitById,
  getUserMonitorTaskById,
  getUserWebhookTokenPublic,
  listMonitorHitPrices,
  listRecentMonitorIngestJobs,
  listUserMonitorAccounts,
  listUserMonitorHits,
  listUserMonitorTasks,
  listUserNotificationChannels,
  resolveUserByWebhookToken,
  rotateUserWebhookToken,
  updateMonitorHitStatus,
  updateUserMonitorTask,
  updateUserNotificationChannel,
} from './src/db/monitorRepository.ts';
import {
  GeminiUpstreamError,
  analyzeCompetitorCopy,
  extractTextFromImageWithGemini,
  generateMyListingCopy,
  generatePriceDecisionAdvice,
  parseListingWithGemini,
} from './server/gemini.ts';
import {
  ThirdPartyVisionUnsupportedError,
  analyzeCompetitorCopyWithThirdParty,
  generateMyListingCopyWithThirdParty,
  generatePriceDecisionAdviceWithThirdParty,
  isKnownTextOnlyThirdPartyModel,
  parseListingWithThirdParty,
  testThirdPartyAiConnection,
} from './server/thirdPartyAi.ts';
import { normalizeAndValidateAiBaseUrl, normalizeAndValidateWebhookUrl } from './server/urlGuard.ts';
import {
  LocalAuthError,
  checkAuthRateLimit,
  loginLocalAccount,
  registerLocalAccount,
} from './server/localAuth.ts';
import { draftMonitorTaskFromNaturalLanguage } from './server/monitorAi.ts';
import {
  checkWebhookIngestRateLimit,
  getIngestLimits,
  getPlaywrightCapability,
  ingestListingsForTask,
  runPlaywrightTaskCrawl,
  startMonitorScheduler,
} from './server/monitorEngine.ts';
import { normalizeIngestPayload } from './server/monitorRules.ts';
import { kickIngestWorker, startIngestWorker } from './server/ingestWorker.ts';
import {
  dispatchUserNotifications,
  sendSingleChannelNotification,
} from './server/notifier.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ---------- Simple Account Auth (No Google / Firebase Network Required) ----------
  const resolveClientIp = (req: express.Request) =>
    String(req.headers['x-forwarded-for'] || req.ip || 'unknown')
      .split(',')[0]
      .trim();

  app.post('/api/auth/register', async (req, res) => {
    try {
      if (!checkAuthRateLimit(resolveClientIp(req))) {
        res.status(429).json({ error: '操作过于频繁，请稍后再试' });
        return;
      }
      const { username, password, displayName } = req.body ?? {};
      const session = await registerLocalAccount({ username, password, displayName });
      res.status(201).json(session);
    } catch (err) {
      if (err instanceof LocalAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('[Local auth register error]', (err as Error).message);
      res.status(500).json({ error: '注册账号失败，请稍后重试' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      if (!checkAuthRateLimit(resolveClientIp(req))) {
        res.status(429).json({ error: '登录尝试过于频繁，请 10 分钟后再试' });
        return;
      }
      const { username, password } = req.body ?? {};
      const session = await loginLocalAccount({ username, password });
      res.json(session);
    } catch (err) {
      if (err instanceof LocalAuthError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      console.error('[Local auth login error]', (err as Error).message);
      res.status(500).json({ error: '登录失败，请稍后重试' });
    }
  });

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.user });
  });

  // ---------- Store / Bootstrap ----------
  app.get('/api/store', requireAuth, async (req: AuthRequest, res) => {
    try {
      const store = await getUserStore(req.user!.uid);
      res.json(store);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '读取数据失败' });
    }
  });

  app.post('/api/store/import', requireAuth, async (req: AuthRequest, res) => {
    try {
      const incoming = req.body as StoreData;
      if (!incoming || !Array.isArray(incoming.items)) {
        res.status(400).json({ error: '备份文件格式无效：缺少 items 数组' });
        return;
      }
      const store = await importUserStore(req.user!.uid, incoming);
      res.json(store);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '导入备份失败' });
    }
  });

  app.post('/api/store/clear-seed', requireAuth, async (req: AuthRequest, res) => {
    try {
      const result = await clearUserSeedData(req.user!.uid);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '清空示例数据失败' });
    }
  });

  // ---------- Competitor Items CRUD ----------
  app.post('/api/items', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body;
      const price = Number(body.currentPrice);
      if (!body.title || !Number.isFinite(price) || price <= 0) {
        res.status(400).json({ error: '请填写商品标题和有效的正数价格' });
        return;
      }

      const targetPrice =
        Number.isFinite(Number(body.alertConfig?.targetPrice)) &&
        Number(body.alertConfig?.targetPrice) > 0
          ? Number(body.alertConfig.targetPrice)
          : Math.max(10, Math.round(price * 0.85));

      const result = await createUserItem(req.user!.uid, {
        platform: body.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
        title: String(body.title).trim(),
        sellerName: String(body.sellerName || '未标注卖家').trim(),
        category: body.category || '综合远程排错',
        sourceUrl: String(body.sourceUrl || '').trim(),
        currentPrice: price,
        originalPrice:
          Number.isFinite(Number(body.originalPrice)) && Number(body.originalPrice) > 0
            ? Number(body.originalPrice)
            : undefined,
        salesSignal: body.salesSignal ? String(body.salesSignal).trim() : undefined,
        serviceTiers: Array.isArray(body.serviceTiers) ? body.serviceTiers : [],
        description: String(body.description || '').trim(),
        alertConfig: {
          enabled: body.alertConfig?.enabled !== false,
          targetPrice,
          dropPercentThreshold: Number(body.alertConfig?.dropPercentThreshold) || 15,
        },
        copyBreakdown: body.copyBreakdown || undefined,
        source: body.source === 'ai_capture' ? 'ai_capture' : 'manual',
        initialNote: body.initialNote || '首次收录报价',
      });

      if (result.triggeredAlert) {
        void dispatchUserNotifications(req.user!.uid, 'price_drop', {
          event: 'price_drop',
          title: `竞品降价预警 · ¥${result.triggeredAlert.previousPrice} → ¥${result.triggeredAlert.newPrice}`,
          summary: result.triggeredAlert.itemTitle,
          details: [
            `平台：${result.triggeredAlert.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}`,
            `触发原因：${result.triggeredAlert.reason}`,
            `目标提醒价：¥${result.triggeredAlert.targetPrice}`,
          ],
          linkUrl: result.item.sourceUrl || undefined,
        }).catch(() => {});
      }

      res.status(201).json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '新增监控商品失败' });
    }
  });

  app.patch('/api/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const updated = await updateUserItem(req.user!.uid, req.params.id, req.body);
      if (!updated) {
        res.status(404).json({ error: '未找到指定商品' });
        return;
      }
      res.json({ item: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '更新商品配置失败' });
    }
  });

  app.delete('/api/items/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const deleted = await deleteUserItem(req.user!.uid, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: '未找到指定商品' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除商品失败' });
    }
  });

  app.post('/api/items/:id/prices', requireAuth, async (req: AuthRequest, res) => {
    try {
      const newPrice = Number(req.body.price);
      if (!Number.isFinite(newPrice) || newPrice <= 0) {
        res.status(400).json({ error: '请输入有效的正数价格' });
        return;
      }
      const source = req.body.source === 'ai_capture' ? 'ai_capture' : 'manual';
      const result = await addUserPriceSnapshot(
        req.user!.uid,
        req.params.id,
        newPrice,
        req.body.note,
        source
      );
      if (!result) {
        res.status(404).json({ error: '未找到指定商品' });
        return;
      }
      if (result.triggeredAlert) {
        void dispatchUserNotifications(req.user!.uid, 'price_drop', {
          event: 'price_drop',
          title: `竞品降价预警 · ¥${result.triggeredAlert.previousPrice} → ¥${result.triggeredAlert.newPrice}`,
          summary: result.triggeredAlert.itemTitle,
          details: [
            `平台：${result.triggeredAlert.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}`,
            `触发原因：${result.triggeredAlert.reason}`,
            `目标提醒价：¥${result.triggeredAlert.targetPrice}`,
          ],
          linkUrl: result.item.sourceUrl || undefined,
        }).catch(() => {});
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '记录报价快照失败' });
    }
  });

  // ---------- Alerts ----------
  app.patch('/api/alerts/read-all', requireAuth, async (req: AuthRequest, res) => {
    try {
      const alerts = await markAllUserAlertsRead(req.user!.uid);
      res.json({ alerts });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '标记已读失败' });
    }
  });

  app.patch('/api/alerts/:id/read', requireAuth, async (req: AuthRequest, res) => {
    try {
      const alert = await markUserAlertRead(req.user!.uid, req.params.id);
      if (!alert) {
        res.status(404).json({ error: '未找到提醒记录' });
        return;
      }
      res.json({ alert });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '更新提醒状态失败' });
    }
  });

  app.delete('/api/alerts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteUserAlert(req.user!.uid, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除提醒记录失败' });
    }
  });

  // ---------- My Listing Drafts ----------
  app.post('/api/drafts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body as Omit<MyListingDraft, 'updatedAt'>;
      if (!body.selectedTitle || !body.description) {
        res.status(400).json({ error: '草稿标题和正文不能为空' });
        return;
      }
      const saved = await upsertUserDraft(req.user!.uid, body);
      res.status(201).json({ draft: saved });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '保存草稿失败' });
    }
  });

  app.delete('/api/drafts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteUserDraft(req.user!.uid, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除草稿失败' });
    }
  });

  // ---------- Third-Party AI Provider Config (Encrypted at Rest) ----------
  app.get('/api/ai-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = await getUserAiConfig(req.user!.uid);
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '读取 AI 接入配置失败' });
    }
  });

  app.put('/api/ai-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const enabled = Boolean(body.enabled);
      const providerName = typeof body.providerName === 'string' ? body.providerName.trim() : '';
      const rawBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;
      const clearApiKey = Boolean(body.clearApiKey);

      const normalizedBaseUrl = rawBaseUrl ? normalizeAndValidateAiBaseUrl(rawBaseUrl) : '';
      if (enabled && !normalizedBaseUrl) {
        res.status(400).json({ error: '启用第三方 AI 前，请填写有效的 HTTPS 接口地址。' });
        return;
      }
      if (enabled && !model) {
        res.status(400).json({ error: '启用第三方 AI 前，请填写模型名称（例如 gpt-4o-mini、deepseek-chat）。' });
        return;
      }

      const config = await upsertUserAiConfig(req.user!.uid, {
        enabled,
        providerName,
        baseUrl: normalizedBaseUrl,
        model,
        apiKey,
        clearApiKey,
      });
      res.json({ config });
    } catch (err) {
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message || '保存 AI 接入配置失败' });
    }
  });

  app.post('/api/ai-config/test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const rawBaseUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
      const model = typeof body.model === 'string' ? body.model.trim() : '';
      const providerName = typeof body.providerName === 'string' ? body.providerName.trim() : '第三方 AI';
      const typedApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';

      const normalizedBaseUrl = normalizeAndValidateAiBaseUrl(rawBaseUrl);
      const effectiveKey = typedApiKey || (await getUserAiEncryptedKey(req.user!.uid));
      if (!effectiveKey) {
        res.status(400).json({ error: '请先输入第三方 API Key（或先保存加密密钥）后再测试连接。' });
        return;
      }

      const result = await testThirdPartyAiConnection({
        providerName,
        baseUrl: normalizedBaseUrl,
        model,
        apiKey: effectiveKey,
      });
      res.json({ result });
    } catch (err) {
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 400;
      res.status(status).json({ error: (err as Error).message || '连接测试失败，请检查配置' });
    }
  });

  app.delete('/api/ai-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const config = await deleteUserAiConfig(req.user!.uid);
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '清除 AI 接入配置失败' });
    }
  });

  // ---------- AI Proxy Routes (Third-Party if Enabled, Otherwise Built-In Gemini) ----------
  app.post('/api/ai/parse-listing', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { rawText, sourceUrl, imageBase64, imageMimeType } = req.body ?? {};
      if (!rawText?.trim() && !imageBase64) {
        res.status(400).json({ error: '请至少粘贴商品文本或上传/粘贴一张商品截图' });
        return;
      }
      const thirdPartyCfg = await getActiveThirdPartyAiConfig(req.user!.uid);
      const hasImage = Boolean(imageBase64 && imageMimeType);

      if (!thirdPartyCfg) {
        const parsed = await parseListingWithGemini({
          rawText,
          sourceUrl,
          imageBase64,
          imageMimeType,
        });
        res.json({ parsed, engine: '内置默认引擎' });
        return;
      }

      const runOcrThenThirdParty = async () => {
        const ocrText = await extractTextFromImageWithGemini({
          imageBase64,
          imageMimeType,
        });
        const mergedText = [
          rawText?.trim() ? `【用户补充粘贴文本】\n${rawText.trim()}` : '',
          `【截图视觉识别文本】\n${ocrText}`,
        ]
          .filter(Boolean)
          .join('\n\n');

        const parsed = await parseListingWithThirdParty(thirdPartyCfg, {
          rawText: mergedText,
          sourceUrl,
        });
        return {
          parsed,
          engine: `${thirdPartyCfg.providerName} (${thirdPartyCfg.model}) · 截图提字后交由第三方解析`,
        };
      };

      // Text-only models (e.g. DeepSeek) cannot accept image_url directly; extract screenshot text first then hand off to third-party AI
      if (hasImage && isKnownTextOnlyThirdPartyModel(thirdPartyCfg)) {
        const result = await runOcrThenThirdParty();
        res.json(result);
        return;
      }

      try {
        const parsed = await parseListingWithThirdParty(thirdPartyCfg, {
          rawText,
          sourceUrl,
          imageBase64,
          imageMimeType,
        });
        res.json({
          parsed,
          engine: `${thirdPartyCfg.providerName} (${thirdPartyCfg.model})`,
        });
      } catch (err) {
        if (hasImage && err instanceof ThirdPartyVisionUnsupportedError) {
          const result = await runOcrThenThirdParty();
          res.json(result);
          return;
        }
        throw err;
      }
    } catch (err) {
      console.error('[AI parse-listing error]', (err as Error).message);
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
      res.status(status).json({
        error: (err as Error).message || 'AI 解析商品信息失败，请稍后重试',
      });
    }
  });

  app.post('/api/ai/analyze-copy', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { itemId } = req.body ?? {};
      const item = await getUserItemById(req.user!.uid, String(itemId || ''));
      if (!item) {
        res.status(404).json({ error: '未找到该监控商品' });
        return;
      }
      const thirdPartyCfg = await getActiveThirdPartyAiConfig(req.user!.uid);
      const breakdown = thirdPartyCfg
        ? await analyzeCompetitorCopyWithThirdParty(thirdPartyCfg, item)
        : await analyzeCompetitorCopy(item);
      const updated = await updateUserItem(req.user!.uid, item.id, { copyBreakdown: breakdown });
      res.json({ item: updated || { ...item, copyBreakdown: breakdown }, breakdown });
    } catch (err) {
      console.error('[AI analyze-copy error]', (err as Error).message);
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
      res.status(status).json({
        error: (err as Error).message || 'AI 拆解商品文案失败，请稍后重试',
      });
    }
  });

  app.post('/api/ai/generate-listing', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { platform, coreFocus, extraEdge, tiers, referencedItemIds } = req.body ?? {};
      const store = await getUserStore(req.user!.uid);
      const selectedCompetitors = Array.isArray(referencedItemIds)
        ? store.items.filter((i) => referencedItemIds.includes(i.id))
        : store.items.slice(0, 3);

      const thirdPartyCfg = await getActiveThirdPartyAiConfig(req.user!.uid);
      const payload = {
        platform: (platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu') as 'xiaohongshu' | 'xianyu',
        coreFocus:
          coreFocus ||
          '远程协助代部署与最后一公里排错（FastGPT、Dify、Ollama本地大模型、Docker容器、AI编程工具环境配置）',
        extraEdge: extraEdge || '',
        tiers: Array.isArray(tiers) ? tiers : [],
        competitors: selectedCompetitors,
      };
      const generated = thirdPartyCfg
        ? await generateMyListingCopyWithThirdParty(thirdPartyCfg, payload)
        : await generateMyListingCopy(payload);
      res.json({ generated });
    } catch (err) {
      console.error('[AI generate-listing error]', (err as Error).message);
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
      res.status(status).json({
        error: (err as Error).message || 'AI 生成上架文案失败，请稍后重试',
      });
    }
  });

  app.post('/api/ai/decision-advice', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { itemId } = req.body ?? {};
      const store = await getUserStore(req.user!.uid);
      const targetItem = store.items.find((i) => i.id === String(itemId || ''));
      if (!targetItem) {
        res.status(404).json({ error: '未找到对应的监控商品' });
        return;
      }
      const thirdPartyCfg = await getActiveThirdPartyAiConfig(req.user!.uid);
      const advice = thirdPartyCfg
        ? await generatePriceDecisionAdviceWithThirdParty(thirdPartyCfg, targetItem, store.items)
        : await generatePriceDecisionAdvice(targetItem, store.items);
      res.json({ advice });
    } catch (err) {
      console.error('[AI decision-advice error]', (err as Error).message);
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
      res.status(status).json({
        error: (err as Error).message || 'AI 生成辅助决策建议失败，请稍后重试',
      });
    }
  });

  // ---------- Goofish Auto-Monitor Routes ----------
  app.get('/api/monitor/overview', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const [tasks, hits, accounts, webhookToken, playwright, recentJobs] = await Promise.all([
        listUserMonitorTasks(uid),
        listUserMonitorHits(uid, 80),
        listUserMonitorAccounts(uid),
        getUserWebhookTokenPublic(uid),
        getPlaywrightCapability(),
        listRecentMonitorIngestJobs(uid, 10),
      ]);
      res.json({ tasks, hits, accounts, webhookToken, playwright, recentJobs });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '加载自动盯盘数据失败' });
    }
  });

  app.post('/api/monitor/tasks/ai-draft', requireAuth, async (req: AuthRequest, res) => {
    try {
      const naturalPrompt = String(req.body?.prompt || '').trim();
      const thirdPartyCfg = await getActiveThirdPartyAiConfig(req.user!.uid);
      const draft = await draftMonitorTaskFromNaturalLanguage(naturalPrompt, thirdPartyCfg);
      res.json({ draft });
    } catch (err) {
      const status = err instanceof GeminiUpstreamError ? err.statusCode : 500;
      res.status(status).json({ error: (err as Error).message || 'AI 生成监控任务失败' });
    }
  });

  app.post('/api/monitor/tasks', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const name = String(body.name || '').trim();
      const keyword = String(body.keyword || '').trim();
      if (!name || !keyword) {
        res.status(400).json({ error: '请填写任务名称和闲鱼搜索关键词' });
        return;
      }
      const task = await createUserMonitorTask(req.user!.uid, {
        name,
        naturalPrompt: body.naturalPrompt,
        keyword,
        category: body.category,
        minPrice: body.minPrice !== undefined && body.minPrice !== '' ? Number(body.minPrice) : undefined,
        maxPrice: body.maxPrice !== undefined && body.maxPrice !== '' ? Number(body.maxPrice) : undefined,
        region: body.region,
        freeShippingOnly: Boolean(body.freeShippingOnly),
        excludeKeywords: Array.isArray(body.excludeKeywords) ? body.excludeKeywords : [],
        aiCriteria: body.aiCriteria,
        autoImportScore: Number(body.autoImportScore) || 0,
        intervalMinutes: Number(body.intervalMinutes) || 30,
        enabled: body.enabled !== false,
      });
      res.status(201).json({ task });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '创建监控任务失败' });
    }
  });

  app.patch('/api/monitor/tasks/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const patch: Record<string, unknown> = {};
      if (body.name !== undefined) patch.name = String(body.name);
      if (body.keyword !== undefined) patch.keyword = String(body.keyword);
      if (body.category !== undefined) patch.category = body.category;
      if (body.minPrice !== undefined) {
        patch.minPrice = body.minPrice === '' || body.minPrice === null ? null : Number(body.minPrice);
      }
      if (body.maxPrice !== undefined) {
        patch.maxPrice = body.maxPrice === '' || body.maxPrice === null ? null : Number(body.maxPrice);
      }
      if (body.region !== undefined) patch.region = String(body.region);
      if (body.freeShippingOnly !== undefined) patch.freeShippingOnly = Boolean(body.freeShippingOnly);
      if (body.excludeKeywords !== undefined && Array.isArray(body.excludeKeywords)) {
        patch.excludeKeywords = body.excludeKeywords;
      }
      if (body.aiCriteria !== undefined) patch.aiCriteria = String(body.aiCriteria);
      if (body.autoImportScore !== undefined) patch.autoImportScore = Number(body.autoImportScore) || 0;
      if (body.intervalMinutes !== undefined) patch.intervalMinutes = Number(body.intervalMinutes) || 30;
      if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);

      const updated = await updateUserMonitorTask(req.user!.uid, req.params.id, patch);
      if (!updated) {
        res.status(404).json({ error: '未找到指定监控任务' });
        return;
      }
      res.json({ task: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '更新监控任务失败' });
    }
  });

  app.delete('/api/monitor/tasks/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const deleted = await deleteUserMonitorTask(req.user!.uid, req.params.id);
      if (!deleted) {
        res.status(404).json({ error: '未找到指定监控任务' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除监控任务失败' });
    }
  });

  app.post('/api/monitor/tasks/:id/run', requireAuth, async (req: AuthRequest, res) => {
    try {
      const task = await getUserMonitorTaskById(req.user!.uid, req.params.id);
      if (!task) {
        res.status(404).json({ error: '未找到指定监控任务' });
        return;
      }
      const runResult = await runPlaywrightTaskCrawl(req.user!.uid, task);
      res.json(runResult);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '执行巡检失败' });
    }
  });

  app.post('/api/monitor/tasks/:id/ingest-test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const task = await getUserMonitorTaskById(req.user!.uid, req.params.id);
      if (!task) {
        res.status(404).json({ error: '未找到指定监控任务' });
        return;
      }
      const normalizedItems = normalizeIngestPayload(req.body);
      if (normalizedItems.length === 0) {
        res.status(400).json({ error: '请提供至少 1 条商品数据进行规则与 AI 过滤测试' });
        return;
      }
      const result = await ingestListingsForTask(
        req.user!.uid,
        task,
        normalizedItems.slice(0, 20),
        {
          runAi: req.body?.runAi !== false,
          sendNotifications: Boolean(req.body?.sendNotifications),
          snapshot: Boolean(req.body?.snapshot),
          source: 'manual',
        }
      );
      res.json({ result });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '执行 AI 过滤实测失败' });
    }
  });

  app.get('/api/monitor/hits/:id/prices', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const hit = await getUserMonitorHitById(uid, req.params.id);
      if (!hit) {
        res.status(404).json({ error: '未找到该发现记录' });
        return;
      }
      const points = await listMonitorHitPrices(uid, hit.id, 200);
      res.json({ points });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '读取价格历史失败' });
    }
  });

  app.post('/api/monitor/hits/:id/import', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const hit = await getUserMonitorHitById(uid, req.params.id);
      if (!hit) {
        res.status(404).json({ error: '未找到该发现记录' });
        return;
      }
      const [task, hitPrices] = await Promise.all([
        getUserMonitorTaskById(uid, hit.taskId),
        listMonitorHitPrices(uid, hit.id, 200),
      ]);
      const targetPrice = Math.max(10, Math.round(hit.price * 0.85));
      const created = await createUserItem(uid, {
        platform: hit.platform,
        title: hit.title,
        sellerName: hit.sellerName,
        category: task?.category || '综合远程排错',
        sourceUrl: hit.sourceUrl,
        currentPrice: hit.price,
        originalPrice: hit.originalPrice,
        salesSignal: hit.salesSignal,
        serviceTiers: [
          { name: '基础报价', price: hit.price, scope: hit.description.slice(0, 120) || hit.title },
        ],
        description: hit.description || hit.aiReason,
        alertConfig: {
          enabled: true,
          targetPrice,
          dropPercentThreshold: 15,
        },
        source: 'monitor',
        initialNote: `由自动盯盘收件箱导入（AI ${hit.aiScore}分）`,
        initialPriceHistory:
          hitPrices.length > 0
            ? hitPrices.map((pt) => ({
                price: pt.price,
                recordedAt: pt.recordedAt,
                source: 'monitor' as const,
              }))
            : undefined,
      });
      const updatedHit = await updateMonitorHitStatus(uid, hit.id, 'imported', created.item.id);
      res.status(201).json({
        item: created.item,
        triggeredAlert: created.triggeredAlert,
        hit: updatedHit,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '导入至价格雷达失败' });
    }
  });

  app.patch('/api/monitor/hits/:id/status', requireAuth, async (req: AuthRequest, res) => {
    try {
      const status = req.body?.status;
      if (status !== 'new' && status !== 'ignored') {
        res.status(400).json({ error: '无效的处理状态' });
        return;
      }
      const hit = await updateMonitorHitStatus(req.user!.uid, req.params.id, status);
      if (!hit) {
        res.status(404).json({ error: '未找到该发现记录' });
        return;
      }
      res.json({ hit });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '更新状态失败' });
    }
  });

  app.delete('/api/monitor/hits/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ok = await deleteUserMonitorHit(req.user!.uid, req.params.id);
      if (!ok) {
        res.status(404).json({ error: '未找到该发现记录' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除发现记录失败' });
    }
  });

  app.post('/api/monitor/accounts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { label, cookieRaw, proxyUrl } = req.body ?? {};
      const account = await createUserMonitorAccount(req.user!.uid, {
        label: String(label || '闲鱼监控账号'),
        cookieRaw: String(cookieRaw || ''),
        proxyUrl: proxyUrl ? String(proxyUrl) : undefined,
      });
      res.status(201).json({ account });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || '保存闲鱼凭据失败' });
    }
  });

  app.delete('/api/monitor/accounts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ok = await deleteUserMonitorAccount(req.user!.uid, req.params.id);
      if (!ok) {
        res.status(404).json({ error: '未找到该账号凭据' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除账号凭据失败' });
    }
  });

  app.post('/api/monitor/webhook-token/rotate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const rotated = await rotateUserWebhookToken(req.user!.uid);
      res.json(rotated);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '生成采集入库 Token 失败' });
    }
  });

  // External token-authenticated webhook ingest (async queue by default; ?mode=sync for <= 20 items)
  app.post('/api/webhooks/monitor-ingest', async (req, res) => {
    try {
      const headerToken = String(req.headers['x-ingest-token'] || '').trim();
      const authHeader = String(req.headers.authorization || '').trim();
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const rawToken = headerToken || bearerToken;

      if (!rawToken) {
        res.status(401).json({ error: '缺少 X-Ingest-Token 鉴权令牌' });
        return;
      }

      const body = req.body ?? {};
      const incoming = normalizeIngestPayload(body);
      if (incoming.length === 0) {
        res.status(400).json({ error: '请求体中未找到有效的商品列表（需包含 items 或 title + price）' });
        return;
      }

      const { maxItemsPerRequest } = getIngestLimits();
      if (incoming.length > maxItemsPerRequest) {
        res.status(413).json({
          error: `单次推送商品数 (${incoming.length}) 超出上限 ${maxItemsPerRequest} 条，请分批推送。`,
          maxItemsPerRequest,
        });
        return;
      }

      const rateCheck = checkWebhookIngestRateLimit(rawToken.slice(0, 24), incoming.length);
      if (!rateCheck.allowed) {
        res.status(429).json({ error: rateCheck.reason || '推送频率过高，请稍后重试' });
        return;
      }

      const userUid = await resolveUserByWebhookToken(rawToken);
      if (!userUid) {
        res.status(401).json({ error: '采集入库令牌无效或已重置' });
        return;
      }

      const tasks = await listUserMonitorTasks(userUid);
      let targetTask = body.taskId
        ? tasks.find((t) => t.id === String(body.taskId))
        : body.taskName
          ? tasks.find((t) => t.name === String(body.taskName))
          : tasks.find((t) => t.enabled) || tasks[0];

      if (!targetTask) {
        targetTask = await createUserMonitorTask(userUid, {
          name: String(body.taskName || '外部采集自动任务'),
          keyword: String(body.keyword || incoming[0]?.title || '闲鱼商品').slice(0, 30),
          aiCriteria: '识别真实有效商品，过滤引流假低价与无关配件。',
          intervalMinutes: 30,
        });
      }

      const isSync =
        String(req.query.mode || '').toLowerCase() === 'sync' || body.sync === true;
      const runAi = body.runAi !== false;
      const sendNotifications = body.sendNotifications !== false;
      const snapshot = Boolean(body.snapshot);

      if (isSync) {
        if (incoming.length > 20) {
          res.status(400).json({
            error: '同步模式（mode=sync）单次最多处理 20 条商品，请去掉 mode=sync 使用异步队列入库。',
          });
          return;
        }
        const result = await ingestListingsForTask(userUid, targetTask, incoming, {
          runAi,
          sendNotifications,
          snapshot,
          source: 'webhook',
        });

        res.json({
          ok: true,
          taskId: targetTask.id,
          taskName: targetTask.name,
          processed: result.processed,
          recommended: result.recommended,
          filtered: result.filtered,
          newCount: result.newCount,
          priceChanged: result.priceChanged,
          delistedCount: result.delistedCount,
          skippedAiCount: result.skippedAiCount,
          priceUpdated: result.priceUpdatedItems.length,
          autoImported: result.autoImportedItems.length,
          notificationsSent: result.notificationsSent,
        });
        return;
      }

      const job = await createMonitorIngestJob(userUid, targetTask.id, incoming, {
        runAi,
        sendNotifications,
        snapshot,
        source: 'webhook',
      });
      kickIngestWorker();

      res.status(202).json({
        ok: true,
        jobId: job.id,
        taskId: targetTask.id,
        taskName: targetTask.name,
        queued: incoming.length,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '外部采集入库失败' });
    }
  });

  app.get('/api/webhooks/monitor-ingest/jobs/:id', async (req, res) => {
    try {
      const headerToken = String(req.headers['x-ingest-token'] || '').trim();
      const authHeader = String(req.headers.authorization || '').trim();
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const rawToken = headerToken || bearerToken;

      if (!rawToken) {
        res.status(401).json({ error: '缺少 X-Ingest-Token 鉴权令牌' });
        return;
      }
      const userUid = await resolveUserByWebhookToken(rawToken);
      if (!userUid) {
        res.status(401).json({ error: '采集入库令牌无效或已重置' });
        return;
      }
      const job = await getMonitorIngestJobById(userUid, req.params.id);
      if (!job) {
        res.status(404).json({ error: '未找到指定入库任务' });
        return;
      }
      res.json({ ok: true, job });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '查询异步入库任务失败' });
    }
  });

  // ---------- Multi-Channel Notification Config Routes ----------
  const VALID_CHANNEL_TYPES = new Set<NotificationChannelType>([
    'wecom',
    'dingtalk',
    'feishu',
    'bark',
    'webhook',
  ]);

  app.get('/api/notifications/channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channels = await listUserNotificationChannels(req.user!.uid);
      res.json({ channels });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '加载通知渠道失败' });
    }
  });

  app.post('/api/notifications/channels', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      const type = String(body.type || '') as NotificationChannelType;
      const name = String(body.name || '').trim();
      const targetUrl = String(body.targetUrl || '').trim();
      if (!VALID_CHANNEL_TYPES.has(type)) {
        res.status(400).json({ error: '不支持的通知渠道类型' });
        return;
      }
      if (!name || !targetUrl) {
        res.status(400).json({ error: '请填写渠道名称和推送地址 / Bark Key' });
        return;
      }
      if (type !== 'bark' || /^https?:\/\//i.test(targetUrl)) {
        normalizeAndValidateWebhookUrl(targetUrl);
      }

      const channel = await createUserNotificationChannel(req.user!.uid, {
        type,
        name,
        targetUrl,
        secret: body.secret ? String(body.secret) : undefined,
        enabled: body.enabled !== false,
        notifyOnPriceDrop: body.notifyOnPriceDrop !== false,
        notifyOnMonitorHit: body.notifyOnMonitorHit !== false,
      });
      res.status(201).json({ channel });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || '创建通知渠道失败' });
    }
  });

  app.patch('/api/notifications/channels/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const body = req.body ?? {};
      if (body.targetUrl && String(body.targetUrl).trim()) {
        const rawTarget = String(body.targetUrl).trim();
        if (/^https?:\/\//i.test(rawTarget)) {
          normalizeAndValidateWebhookUrl(rawTarget);
        }
      }
      const updated = await updateUserNotificationChannel(req.user!.uid, req.params.id, {
        name: body.name !== undefined ? String(body.name) : undefined,
        targetUrl: body.targetUrl !== undefined ? String(body.targetUrl) : undefined,
        secret: body.secret !== undefined ? String(body.secret) : undefined,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
        notifyOnPriceDrop:
          body.notifyOnPriceDrop !== undefined ? Boolean(body.notifyOnPriceDrop) : undefined,
        notifyOnMonitorHit:
          body.notifyOnMonitorHit !== undefined ? Boolean(body.notifyOnMonitorHit) : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: '未找到指定通知渠道' });
        return;
      }
      res.json({ channel: updated });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message || '更新通知渠道失败' });
    }
  });

  app.delete('/api/notifications/channels/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const ok = await deleteUserNotificationChannel(req.user!.uid, req.params.id);
      if (!ok) {
        res.status(404).json({ error: '未找到指定通知渠道' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '删除通知渠道失败' });
    }
  });

  app.post('/api/notifications/channels/:id/test', requireAuth, async (req: AuthRequest, res) => {
    try {
      const channel = await getDecryptedNotificationChannelById(req.user!.uid, req.params.id);
      if (!channel) {
        res.status(404).json({ error: '未找到指定通知渠道' });
        return;
      }
      const delivery = await sendSingleChannelNotification(channel, {
        event: 'test',
        title: '价脉雷达 · 通知通道连通性测试',
        summary: `渠道「${channel.name}」配置已生效！`,
        details: [
          '当竞品触发降价预警或自动盯盘命中高分闲鱼商品时，消息将通过此渠道实时送达。',
          `测试时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
        ],
      });
      const channels = await listUserNotificationChannels(req.user!.uid);
      res.json({ delivery, channels });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message || '发送测试通知失败' });
    }
  });

  // Ensure unmatched /api/* routes return JSON 404 instead of falling through to SPA HTML
  app.use('/api', (req: express.Request, res: express.Response) => {
    res.status(404).json({
      error: `未找到接口 ${req.method} ${req.originalUrl}，请确认已发布最新服务端代码。`,
    });
  });

  // Ensure /api/* always returns JSON on malformed body / payload-too-large / unhandled errors
  app.use('/api', (err: Error & { status?: number; type?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (err.type === 'entity.too.large' || status === 413) {
      res.status(413).json({ error: '上传的截图体积过大，请适当压缩或裁剪截图后再试。' });
      return;
    }
    res.status(status).json({ error: err.message || '服务端请求处理失败，请稍后重试。' });
  });

  // ---------- Vite Dev / Static Prod ----------
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`价脉雷达服务端已启动: http://0.0.0.0:${PORT}`);
    startIngestWorker();
    startMonitorScheduler();
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
