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
  deleteUserAlert,
  deleteUserDraft,
  deleteUserItem,
  getUserItemById,
  getUserStore,
  importUserStore,
  markAllUserAlertsRead,
  markUserAlertRead,
  updateUserItem,
  upsertUserDraft,
} from './src/db/repository.ts';
import {
  analyzeCompetitorCopy,
  generateMyListingCopy,
  generatePriceDecisionAdvice,
  parseListingWithGemini,
} from './server/gemini.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '15mb' }));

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

  // ---------- Gemini AI Proxy Routes ----------
  app.post('/api/ai/parse-listing', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { rawText, sourceUrl, imageBase64, imageMimeType } = req.body ?? {};
      if (!rawText?.trim() && !imageBase64) {
        res.status(400).json({ error: '请至少粘贴商品文本或上传/粘贴一张商品截图' });
        return;
      }
      const parsed = await parseListingWithGemini({
        rawText,
        sourceUrl,
        imageBase64,
        imageMimeType,
      });
      res.json({ parsed });
    } catch (err) {
      console.error('[AI parse-listing error]', err);
      res.status(500).json({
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
      const breakdown = await analyzeCompetitorCopy(item);
      const updated = await updateUserItem(req.user!.uid, item.id, { copyBreakdown: breakdown });
      res.json({ item: updated || { ...item, copyBreakdown: breakdown }, breakdown });
    } catch (err) {
      console.error('[AI analyze-copy error]', err);
      res.status(500).json({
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

      const generated = await generateMyListingCopy({
        platform: platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
        coreFocus:
          coreFocus ||
          '远程协助代部署与最后一公里排错（FastGPT、Dify、Ollama本地大模型、Docker容器、AI编程工具环境配置）',
        extraEdge: extraEdge || '',
        tiers: Array.isArray(tiers) ? tiers : [],
        competitors: selectedCompetitors,
      });
      res.json({ generated });
    } catch (err) {
      console.error('[AI generate-listing error]', err);
      res.status(500).json({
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
      const advice = await generatePriceDecisionAdvice(targetItem, store.items);
      res.json({ advice });
    } catch (err) {
      console.error('[AI decision-advice error]', err);
      res.status(500).json({
        error: (err as Error).message || 'AI 生成辅助决策建议失败，请稍后重试',
      });
    }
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
