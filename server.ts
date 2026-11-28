import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import type { MyListingDraft, StoreData } from './src/types.ts';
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
import { normalizeAndValidateAiBaseUrl } from './server/urlGuard.ts';
import {
  LocalAuthError,
  checkAuthRateLimit,
  loginLocalAccount,
  registerLocalAccount,
} from './server/localAuth.ts';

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
  });
}

startServer().catch((err) => {
  console.error('Server startup failed:', err);
  process.exit(1);
});
