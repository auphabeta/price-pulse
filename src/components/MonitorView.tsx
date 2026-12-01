import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FlaskConical,
  History,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Webhook,
} from 'lucide-react';
import type {
  CompetitorItem,
  MonitorHit,
  MonitorHitEventType,
  MonitorHitPricePoint,
  MonitorIngestResult,
  MonitorOverviewData,
  MonitorTask,
  PriceAlertEvent,
  PricePoint,
  ServiceCategory,
} from '../types';
import { api, formatDateTime, SERVICE_CATEGORIES } from '../lib/api';
import MonitorOverviewCard from './MonitorOverviewCard';
import ItemTrendSparkline from './ItemTrendSparkline';

interface MonitorViewProps {
  alerts: PriceAlertEvent[];
  activeAiLabel?: string;
  onItemImported: (item: CompetitorItem, alert: PriceAlertEvent | null) => void;
  onItemsBatchSynced: (items: CompetitorItem[], alerts: PriceAlertEvent[]) => void;
  onSendItemToWorkbench: (itemId: string) => void;
  onOpenItem: (itemId: string) => void;
  onGoToAlerts: () => void;
  onNotify: (msg: string, tone?: 'neutral' | 'alert') => void;
}

type MonitorSubTab = 'tasks' | 'inbox' | 'credentials';
type ScriptTab = 'tampermonkey' | 'node' | 'curl';

const QUICK_PROMPTS = [
  {
    label: '150元内 FastGPT/Dify 远程部署（排教程）',
    prompt:
      '帮我盯闲鱼 150 元以内的 FastGPT 或 Dify 远程部署服务，排除纯教程、卖资料和引流课，优先真人开发者一对一远程解决',
  },
  {
    label: '100元内 Ollama 本地大模型安装',
    prompt:
      '监控闲鱼 30 到 100 元的 Ollama 本地大模型或 DeepSeek 本地部署服务，排除卖显卡和纯视频教程，需要包调通显卡加速',
  },
  {
    label: '80元内 Docker/AI 编程环境排错',
    prompt:
      '盯盘闲鱼 80 元以下的 Docker 报错排查、Cursor 或 Claude Code 环境配置服务，排除代写作业，筛选高响应技术卖家',
  },
];

interface TaskFormState {
  name: string;
  naturalPrompt: string;
  keyword: string;
  category: ServiceCategory;
  minPrice: string;
  maxPrice: string;
  region: string;
  freeShippingOnly: boolean;
  excludeKeywords: string;
  aiCriteria: string;
  autoImportScore: string;
  intervalMinutes: string;
}

const EMPTY_TASK_FORM: TaskFormState = {
  name: '',
  naturalPrompt: '',
  keyword: '',
  category: 'FastGPT',
  minPrice: '',
  maxPrice: '150',
  region: '',
  freeShippingOnly: false,
  excludeKeywords: '教程,资料,网盘,合集',
  aiCriteria: '优先真实开发者一对一远程部署与排错服务，排除纯卖PDF教程、虚假低价引流与私聊加价帖。',
  autoImportScore: '80',
  intervalMinutes: '30',
};

interface TestListingDraft {
  title: string;
  price: string;
  originalPrice: string;
  sellerName: string;
  region: string;
  salesSignal: string;
  sourceUrl: string;
  description: string;
  sendNotifications: boolean;
}

function buildSampleTestListing(task: MonitorTask): TestListingDraft {
  const targetPrice =
    task.maxPrice && task.maxPrice > 25 ? Math.max(19, Math.round(task.maxPrice * 0.72)) : 68;
  return {
    title: `${task.keyword} 远程一对一安装部署排错｜包调通可用｜不成功不收费`,
    price: String(targetPrice),
    originalPrice: String(Math.round(targetPrice * 1.35)),
    sellerName: '全栈云端部署工作室',
    region: task.region || '杭州',
    salesSignal: '64人想要 · 芝麻信用极好',
    sourceUrl: `https://www.goofish.com/item?id=demo_${Date.now().toString().slice(-6)}`,
    description: `专注 ${task.keyword} 与 ${task.category} 本地/云服务器部署，支持向日葵或 ToDesk 远程操作，现场验证接口与知识库正常响应后确认收货，提供 7 天配置答疑，非卖资料纯人工交付。`,
    sendNotifications: false,
  };
}

function buildTampermonkeyScript(endpoint: string, token: string, taskId: string): string {
  const safeToken = token || '请在此填入刚生成的_jmr_ingest_令牌';
  const taskLine = taskId ? `const TARGET_TASK_ID = ${JSON.stringify(taskId)};` : `const TARGET_TASK_ID = ''; // 留空则自动匹配第一个启用任务`;
  return `// ==UserScript==
// @name         价脉雷达 · 闲鱼网页版一键采集推送
// @namespace    https://pricepulse.local/
// @version      1.0.0
// @description  在闲鱼网页版 (goofish.com) 搜索列表页一键提取当前页商品并推送到价脉雷达 AI 筛选与自动追价
// @match        https://www.goofish.com/*
// @match        https://2.taobao.com/*
// @grant        GM_xmlhttpRequest
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  const ENDPOINT = ${JSON.stringify(endpoint)};
  const INGEST_TOKEN = ${JSON.stringify(safeToken)};
  ${taskLine}

  function extractVisibleListings() {
    const anchors = Array.from(document.querySelectorAll('a[href*="item?id="], a[href*="/item/"]'));
    const seen = new Set();
    const items = [];

    for (const a of anchors) {
      const href = a.href;
      if (!href || seen.has(href)) continue;
      const card = a.closest('[class*="card"], [class*="item"], li, div') || a;
      const text = (card.innerText || a.innerText || '').trim();
      if (!text || text.length < 4) continue;

      const priceMatch = text.match(/[¥￥]\\s*([0-9]+(?:\\.[0-9]+)?)/);
      if (!priceMatch) continue;
      const price = Number(priceMatch[1]);
      if (!Number.isFinite(price) || price <= 0) continue;

      const lines = text.split('\\n').map((s) => s.trim()).filter(Boolean);
      const title = lines.find((l) => !/^[¥￥0-9.,\\s]+$/.test(l) && l.length >= 4) || lines[0] || '';
      if (!title) continue;

      const wantsLine = lines.find((l) => /人想要|信用|包邮|发货/.test(l)) || '';
      const sellerLine = lines.find((l) => l !== title && !/[¥￥]/.test(l) && l.length <= 24) || '闲鱼卖家';
      const idMatch = href.match(/[?&]id=([^&]+)/);
      const freeShipping = /(不包邮|邮费自理|运费自理|运费另算|到付|自提|不含运费)/.test(text)
        ? false
        : /(包邮|免运费|免邮)/.test(text)
          ? true
          : undefined;

      seen.add(href);
      items.push({
        externalId: idMatch ? idMatch[1] : href,
        platform: 'xianyu',
        title: title.slice(0, 120),
        price,
        sellerName: sellerLine,
        salesSignal: wantsLine,
        freeShipping,
        sourceUrl: href,
        description: text.slice(0, 600),
      });
      if (items.length >= 20) break;
    }
    return items;
  }

  function mountPushButton() {
    if (document.getElementById('jiamai-push-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'jiamai-push-btn';
    btn.textContent = '推送本页到价脉雷达 AI 筛选';
    Object.assign(btn.style, {
      position: 'fixed',
      right: '20px',
      bottom: '24px',
      zIndex: '99999',
      padding: '10px 14px',
      background: '#0F172A',
      color: '#FFFFFF',
      border: '1px solid #334155',
      borderRadius: '6px',
      fontSize: '12px',
      fontWeight: '600',
      cursor: 'pointer',
      boxShadow: '0 4px 12px rgba(15,23,42,0.18)',
    });

    btn.onclick = () => {
      const items = extractVisibleListings();
      if (items.length === 0) {
        btn.textContent = '未识别到商品卡片，请先滚动列表';
        setTimeout(() => (btn.textContent = '推送本页到价脉雷达 AI 筛选'), 2600);
        return;
      }
      btn.disabled = true;
      btn.textContent = '正在推送 ' + items.length + ' 条给 AI 筛选...';
      GM_xmlhttpRequest({
        method: 'POST',
        url: ENDPOINT + '?mode=sync',
        headers: {
          'Content-Type': 'application/json',
          'X-Ingest-Token': INGEST_TOKEN,
        },
        data: JSON.stringify({
          ...(TARGET_TASK_ID ? { taskId: TARGET_TASK_ID } : {}),
          items,
        }),
        onload: (res) => {
          btn.disabled = false;
          try {
            const data = JSON.parse(res.responseText || '{}');
            if (res.status >= 200 && res.status < 300 && data.ok) {
              const rec = Number(data.recommended || 0);
              const upd = Number(data.priceUpdated || 0);
              const cached = Number(data.skippedAiCount || 0);
              btn.textContent =
                '推送成功：推荐 ' + rec + ' 条 / 追价 ' + upd + ' 条' + (cached > 0 ? ' / 复用缓存 ' + cached + ' 条' : '');
            } else {
              btn.textContent = '推送失败：' + (data.error || res.status);
            }
          } catch {
            btn.textContent = '推送完成 (HTTP ' + res.status + ')';
          }
          setTimeout(() => (btn.textContent = '推送本页到价脉雷达 AI 筛选'), 4000);
        },
        onerror: () => {
          btn.disabled = false;
          btn.textContent = '网络请求失败，请检查服务地址';
          setTimeout(() => (btn.textContent = '推送本页到价脉雷达 AI 筛选'), 3500);
        },
      });
    };

    document.body.appendChild(btn);
  }

  setTimeout(mountPushButton, 1200);
})();
`;
}

function buildNodeCollectorScript(endpoint: string, token: string, taskId: string): string {
  const safeToken = token || '请在此填入刚生成的_jmr_ingest_令牌';
  return `// goofish-push-agent.mjs — 价脉雷达本地采集推送代理（默认异步队列入库，单次最多 200 条）
// 运行方式: node goofish-push-agent.mjs [本地采集结果JSON文件路径] [--snapshot]
// 也支持在本地 Playwright / cron 任务中直接调用 pushToPricePulse(items) 与 pollJob(jobId)

const ENDPOINT = ${JSON.stringify(endpoint)};
const INGEST_TOKEN = ${JSON.stringify(safeToken)};
const TARGET_TASK_ID = ${JSON.stringify(taskId || '')};

export async function pushToPricePulse(items, options = {}) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Ingest-Token': INGEST_TOKEN,
    },
    body: JSON.stringify({
      ...(TARGET_TASK_ID ? { taskId: TARGET_TASK_ID } : {}),
      ...(options.snapshot ? { snapshot: true } : {}),
      items,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'HTTP ' + res.status);
  }
  return data; // 202: { ok, jobId, taskId, taskName, queued }
}

export async function pollJob(jobId, intervalMs = 1500, timeoutMs = 120000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const res = await fetch(ENDPOINT + '/jobs/' + encodeURIComponent(jobId), {
      headers: { 'X-Ingest-Token': INGEST_TOKEN },
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'HTTP ' + res.status);
    }
    if (data.job?.status === 'done' || data.job?.status === 'failed') {
      return data.job;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('轮询任务超时');
}

// CLI 直接运行：从 JSON 文件读取列表并推送至异步队列
import fs from 'node:fs';
const inputFile = process.argv[2];
const isSnapshot = process.argv.includes('--snapshot');
if (inputFile) {
  const raw = JSON.parse(fs.readFileSync(inputFile, 'utf8'));
  const items = Array.isArray(raw) ? raw : raw.items || [raw];
  pushToPricePulse(items, { snapshot: isSnapshot })
    .then(async (queued) => {
      console.log('已进入后台入库队列:', queued);
      if (queued.jobId) {
        const job = await pollJob(queued.jobId);
        console.log('后台处理结果:', job.status, job.result || job.error);
      }
    })
    .catch((err) => {
      console.error('推送失败:', err.message);
      process.exit(1);
    });
} else {
  console.log('用法: node goofish-push-agent.mjs ./listings.json [--snapshot]');
}
`;
}

function buildCurlCommand(endpoint: string, token: string, taskId: string): string {
  const safeToken = token || '<YOUR_X_INGEST_TOKEN>';
  const payload = {
    ...(taskId ? { taskId } : {}),
    items: [
      {
        title: 'FastGPT 本地部署+知识库向量调优 远程一对一包通',
        price: 78,
        sellerName: '云原生排错师',
        region: '上海',
        salesSignal: '52人想要',
        sourceUrl: 'https://www.goofish.com/item?id=81234567890',
        description: '远程向日葵部署 FastGPT + OneAPI + Milvus，测试正常后确认收货。',
      },
    ],
  };
  return `curl -X POST ${JSON.stringify(endpoint)} \\
  -H "Content-Type: application/json" \\
  -H "X-Ingest-Token: ${safeToken}" \\
  -d '${JSON.stringify(payload, null, 2)}'`;
}

export default function MonitorView({
  alerts,
  activeAiLabel,
  onItemImported,
  onItemsBatchSynced,
  onSendItemToWorkbench,
  onOpenItem,
  onGoToAlerts,
  onNotify,
}: MonitorViewProps) {
  const [overview, setOverview] = useState<MonitorOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [subTab, setSubTab] = useState<MonitorSubTab>('tasks');

  // Natural-language AI task creation
  const [nlPrompt, setNlPrompt] = useState('');
  const [draftingAi, setDraftingAi] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskForm, setTaskForm] = useState<TaskFormState>(EMPTY_TASK_FORM);
  const [savingTask, setSavingTask] = useState(false);

  // Task list actions
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const [runNoticeByTask, setRunNoticeByTask] = useState<Record<string, { ok: boolean; text: string }>>({});

  // Inline AI screening test bench per task
  const [testingTaskId, setTestingTaskId] = useState<string | null>(null);
  const [testDraft, setTestDraft] = useState<TestListingDraft | null>(null);
  const [runningTestIngest, setRunningTestIngest] = useState(false);
  const [lastIngestSummary, setLastIngestSummary] = useState<{
    taskId: string;
    result: MonitorIngestResult;
  } | null>(null);

  // Discovery inbox filters & actions
  const [inboxTaskFilter, setInboxTaskFilter] = useState<string>('all');
  const [inboxVerdictFilter, setInboxVerdictFilter] = useState<'all' | 'recommended' | 'filtered'>(
    'recommended'
  );
  const [inboxStatusFilter, setInboxStatusFilter] = useState<'active' | 'all' | 'linked' | 'ignored'>(
    'all'
  );
  const [inboxEventFilter, setInboxEventFilter] = useState<'all' | MonitorHitEventType>('all');
  const [busyHitId, setBusyHitId] = useState<string | null>(null);
  const [expandedPriceHitIds, setExpandedPriceHitIds] = useState<Record<string, boolean>>({});
  const [hitPricesById, setHitPricesById] = useState<Record<string, MonitorHitPricePoint[]>>({});
  const [loadingPriceHitIds, setLoadingPriceHitIds] = useState<Record<string, boolean>>({});
  const [priceErrorByHitId, setPriceErrorByHitId] = useState<Record<string, string>>({});

  // Credentials & scripts tab
  const [freshToken, setFreshToken] = useState<string>('');
  const [rotatingToken, setRotatingToken] = useState(false);
  const [scriptTab, setScriptTab] = useState<ScriptTab>('tampermonkey');
  const [scriptTaskId, setScriptTaskId] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Account vault form
  const [accLabel, setAccLabel] = useState('');
  const [accCookie, setAccCookie] = useState('');
  const [accProxy, setAccProxy] = useState('');
  const [savingAcc, setSavingAcc] = useState(false);
  const [accError, setAccError] = useState<string | null>(null);
  const [deletingAccId, setDeletingAccId] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await api.getMonitorOverview();
      setOverview(data);
    } catch (err) {
      setLoadError((err as Error).message || '加载自动盯盘数据失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const webhookEndpoint =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/monitor-ingest`
      : '/api/webhooks/monitor-ingest';

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
      onNotify('已复制到剪贴板');
    } catch {
      onNotify('复制失败，请手动选中复制');
    }
  };

  const handleDownloadFile = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`已下载 ${filename}`);
  };

  const handleAiGenerateDraft = async (customPrompt?: string) => {
    const promptText = (customPrompt ?? nlPrompt).trim();
    if (!promptText) {
      setDraftError('请先输入一句监控需求，或点击下方示例场景');
      return;
    }
    if (customPrompt) {
      setNlPrompt(customPrompt);
    }
    setDraftingAi(true);
    setDraftError(null);
    try {
      const { draft } = await api.aiDraftMonitorTask(promptText);
      setTaskForm({
        name: draft.name,
        naturalPrompt: promptText,
        keyword: draft.keyword,
        category: draft.category,
        minPrice: draft.minPrice ? String(draft.minPrice) : '',
        maxPrice: draft.maxPrice ? String(draft.maxPrice) : '',
        region: draft.region || '',
        freeShippingOnly: Boolean(draft.freeShippingOnly),
        excludeKeywords: (draft.excludeKeywords || []).join(', '),
        aiCriteria: draft.aiCriteria || '',
        autoImportScore: String(draft.autoImportScore ?? 80),
        intervalMinutes: String(draft.intervalMinutes ?? 30),
      });
      setShowTaskForm(true);
      onNotify('AI 已生成结构化盯盘规则，确认无误后点击保存即可启用');
    } catch (err) {
      setDraftError((err as Error).message || 'AI 生成监控规则失败');
    } finally {
      setDraftingAi(false);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.keyword.trim()) {
      setDraftError('请输入至少一个搜索关键词');
      return;
    }
    setSavingTask(true);
    setDraftError(null);
    try {
      const excludeKeywords = taskForm.excludeKeywords
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const minPrice = Number(taskForm.minPrice);
      const maxPrice = Number(taskForm.maxPrice);

      const { task } = await api.createMonitorTask({
        name: taskForm.name.trim() || `${taskForm.keyword.trim()} 盯盘任务`,
        naturalPrompt: taskForm.naturalPrompt.trim() || nlPrompt.trim(),
        keyword: taskForm.keyword.trim(),
        category: taskForm.category,
        minPrice: Number.isFinite(minPrice) && minPrice > 0 ? minPrice : undefined,
        maxPrice: Number.isFinite(maxPrice) && maxPrice > 0 ? maxPrice : undefined,
        region: taskForm.region.trim() || undefined,
        freeShippingOnly: taskForm.freeShippingOnly,
        excludeKeywords,
        aiCriteria: taskForm.aiCriteria.trim(),
        autoImportScore: Number(taskForm.autoImportScore) || 0,
        intervalMinutes: Number(taskForm.intervalMinutes) || 30,
        enabled: true,
      });

      setOverview((prev) =>
        prev ? { ...prev, tasks: [task, ...prev.tasks] } : prev
      );
      setShowTaskForm(false);
      setNlPrompt('');
      setTaskForm(EMPTY_TASK_FORM);
      setSubTab('tasks');
      onNotify(`监控任务「${task.name}」已创建并启用`);
    } catch (err) {
      setDraftError((err as Error).message || '保存监控任务失败');
    } finally {
      setSavingTask(false);
    }
  };

  const handleToggleTask = async (task: MonitorTask) => {
    setBusyTaskId(task.id);
    try {
      const { task: updated } = await api.updateMonitorTask(task.id, { enabled: !task.enabled });
      setOverview((prev) =>
        prev
          ? { ...prev, tasks: prev.tasks.map((t) => (t.id === updated.id ? updated : t)) }
          : prev
      );
      onNotify(updated.enabled ? `已启用任务「${updated.name}」` : `已暂停任务「${updated.name}」`);
    } catch (err) {
      onNotify((err as Error).message || '更新任务状态失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDeleteTask = async (task: MonitorTask) => {
    setBusyTaskId(task.id);
    try {
      await api.deleteMonitorTask(task.id);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              tasks: prev.tasks.filter((t) => t.id !== task.id),
              hits: prev.hits.filter((h) => h.taskId !== task.id),
            }
          : prev
      );
      setConfirmDeleteTaskId(null);
      if (testingTaskId === task.id) {
        setTestingTaskId(null);
        setTestDraft(null);
      }
      onNotify(`已删除监控任务「${task.name}」`);
    } catch (err) {
      onNotify((err as Error).message || '删除监控任务失败');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleRunTaskNow = async (task: MonitorTask) => {
    setBusyTaskId(task.id);
    try {
      const res = await api.runMonitorTask(task.id);
      setRunNoticeByTask((prev) => ({
        ...prev,
        [task.id]: { ok: res.ok, text: res.message },
      }));
      if (res.ingestResult) {
        const syncedItems = [
          ...res.ingestResult.priceUpdatedItems,
          ...res.ingestResult.autoImportedItems,
        ];
        if (syncedItems.length > 0 || res.ingestResult.triggeredAlerts.length > 0) {
          onItemsBatchSynced(syncedItems, res.ingestResult.triggeredAlerts);
        }
        await loadOverview();
      }
      onNotify(res.message, res.ok ? 'alert' : 'neutral');
    } catch (err) {
      const msg = (err as Error).message || '触发巡检失败';
      setRunNoticeByTask((prev) => ({ ...prev, [task.id]: { ok: false, text: msg } }));
      onNotify(msg);
    } finally {
      setBusyTaskId(null);
    }
  };

  const openTestBench = (task: MonitorTask) => {
    if (testingTaskId === task.id) {
      setTestingTaskId(null);
      setTestDraft(null);
      return;
    }
    setTestingTaskId(task.id);
    setTestDraft(buildSampleTestListing(task));
    setLastIngestSummary(null);
  };

  const handleSubmitTestIngest = async (task: MonitorTask) => {
    if (!testDraft || !testDraft.title.trim()) return;
    const priceNum = Number(testDraft.price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      onNotify('请输入有效的商品价格');
      return;
    }
    const origNum = Number(testDraft.originalPrice);

    setRunningTestIngest(true);
    try {
      const { result } = await api.testIngestMonitorTask(task.id, {
        runAi: true,
        sendNotifications: testDraft.sendNotifications,
        items: [
          {
            platform: 'xianyu',
            title: testDraft.title.trim(),
            price: priceNum,
            originalPrice: Number.isFinite(origNum) && origNum > 0 ? origNum : undefined,
            sellerName: testDraft.sellerName.trim() || '闲鱼卖家',
            region: testDraft.region.trim() || undefined,
            salesSignal: testDraft.salesSignal.trim() || undefined,
            sourceUrl: testDraft.sourceUrl.trim() || undefined,
            description: testDraft.description.trim() || undefined,
          },
        ],
      });

      setLastIngestSummary({ taskId: task.id, result });
      const syncedItems = [...result.priceUpdatedItems, ...result.autoImportedItems];
      if (syncedItems.length > 0 || result.triggeredAlerts.length > 0) {
        onItemsBatchSynced(syncedItems, result.triggeredAlerts);
      }

      const freshOverview = await api.getMonitorOverview();
      setOverview(freshOverview);

      const firstHit = result.hits[0];
      if (firstHit) {
        onNotify(
          `AI 研判完成（${firstHit.aiScore}分 · ${firstHit.aiVerdict === 'recommended' ? '推荐' : '已过滤'}）${
            result.priceUpdatedItems.length > 0
              ? '，并已自动追价更新已有竞品'
              : result.autoImportedItems.length > 0
                ? '，并已自动收入价格雷达'
                : ''
          }`,
          firstHit.aiVerdict === 'recommended' ? 'alert' : 'neutral'
        );
      }
    } catch (err) {
      onNotify((err as Error).message || 'AI 筛选实测失败');
    } finally {
      setRunningTestIngest(false);
    }
  };

  const handleImportHit = async (hit: MonitorHit, jumpToWorkbench = false) => {
    setBusyHitId(hit.id);
    try {
      const res = await api.importMonitorHit(hit.id);
      onItemImported(res.item, res.triggeredAlert);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              hits: prev.hits.map((h) =>
                h.id === hit.id
                  ? res.hit || { ...h, status: 'imported', linkedItemId: res.item.id }
                  : h
              ),
            }
          : prev
      );
      if (jumpToWorkbench) {
        onSendItemToWorkbench(res.item.id);
      }
    } catch (err) {
      onNotify((err as Error).message || '收入价格雷达失败');
    } finally {
      setBusyHitId(null);
    }
  };

  const handleSetHitStatus = async (hit: MonitorHit, status: 'new' | 'ignored') => {
    setBusyHitId(hit.id);
    try {
      const { hit: updated } = await api.updateMonitorHitStatus(hit.id, status);
      setOverview((prev) =>
        prev
          ? { ...prev, hits: prev.hits.map((h) => (h.id === hit.id ? updated : h)) }
          : prev
      );
    } catch (err) {
      onNotify((err as Error).message || '更新状态失败');
    } finally {
      setBusyHitId(null);
    }
  };

  const handleDeleteHit = async (hit: MonitorHit) => {
    setBusyHitId(hit.id);
    try {
      await api.deleteMonitorHit(hit.id);
      setOverview((prev) =>
        prev ? { ...prev, hits: prev.hits.filter((h) => h.id !== hit.id) } : prev
      );
    } catch (err) {
      onNotify((err as Error).message || '删除记录失败');
    } finally {
      setBusyHitId(null);
    }
  };

  const handleRotateToken = async () => {
    setRotatingToken(true);
    try {
      const res = await api.rotateMonitorWebhookToken();
      setFreshToken(res.token);
      setOverview((prev) => (prev ? { ...prev, webhookToken: res.meta } : prev));
      onNotify('已生成新的专属 Webhook 入库令牌，请及时复制保存');
    } catch (err) {
      onNotify((err as Error).message || '生成令牌失败');
    } finally {
      setRotatingToken(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accCookie.trim()) {
      setAccError('请粘贴闲鱼网页版 Cookie 字符串');
      return;
    }
    setSavingAcc(true);
    setAccError(null);
    try {
      const { account } = await api.createMonitorAccount({
        label: accLabel.trim() || '默认闲鱼账号',
        cookieRaw: accCookie.trim(),
        proxyUrl: accProxy.trim() || undefined,
      });
      setOverview((prev) =>
        prev ? { ...prev, accounts: [account, ...prev.accounts] } : prev
      );
      setAccLabel('');
      setAccCookie('');
      setAccProxy('');
      onNotify(`已加密存入闲鱼账号凭据「${account.label}」`);
    } catch (err) {
      setAccError((err as Error).message || '保存账号凭据失败');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleDeleteAccount = async (id: string) => {
    setDeletingAccId(id);
    try {
      await api.deleteMonitorAccount(id);
      setOverview((prev) =>
        prev ? { ...prev, accounts: prev.accounts.filter((a) => a.id !== id) } : prev
      );
      onNotify('已删除该账号凭据');
    } catch (err) {
      onNotify((err as Error).message || '删除凭据失败');
    } finally {
      setDeletingAccId(null);
    }
  };

  const handleToggleHitPrices = async (hitId: string) => {
    const nextOpen = !expandedPriceHitIds[hitId];
    setExpandedPriceHitIds((prev) => ({ ...prev, [hitId]: nextOpen }));
    if (!nextOpen || hitPricesById[hitId]) return;

    setLoadingPriceHitIds((prev) => ({ ...prev, [hitId]: true }));
    setPriceErrorByHitId((prev) => {
      const copy = { ...prev };
      delete copy[hitId];
      return copy;
    });
    try {
      const { points } = await api.getMonitorHitPrices(hitId);
      setHitPricesById((prev) => ({ ...prev, [hitId]: points }));
    } catch (err) {
      setPriceErrorByHitId((prev) => ({
        ...prev,
        [hitId]: (err as Error).message || '加载价格历史失败',
      }));
    } finally {
      setLoadingPriceHitIds((prev) => ({ ...prev, [hitId]: false }));
    }
  };

  const tasks = overview?.tasks || [];
  const hits = overview?.hits || [];
  const accounts = overview?.accounts || [];
  const recentJobs = overview?.recentJobs || [];

  const filteredHits = useMemo(() => {
    return hits.filter((h) => {
      if (inboxTaskFilter !== 'all' && h.taskId !== inboxTaskFilter) return false;
      if (inboxVerdictFilter === 'recommended' && h.aiVerdict !== 'recommended') return false;
      if (inboxVerdictFilter === 'filtered' && h.aiVerdict !== 'filtered') return false;
      if (inboxStatusFilter === 'active' && h.status !== 'new') return false;
      if (
        inboxStatusFilter === 'linked' &&
        h.status !== 'imported' &&
        h.status !== 'price_updated'
      ) {
        return false;
      }
      if (inboxStatusFilter === 'ignored' && h.status !== 'ignored') return false;
      if (inboxEventFilter !== 'all' && h.lastEvent !== inboxEventFilter) return false;
      return true;
    });
  }, [hits, inboxTaskFilter, inboxVerdictFilter, inboxStatusFilter, inboxEventFilter]);

  const recommendedNewCount = hits.filter(
    (h) => h.aiVerdict === 'recommended' && h.status === 'new'
  ).length;

  const currentScriptText = useMemo(() => {
    if (scriptTab === 'tampermonkey') {
      return buildTampermonkeyScript(webhookEndpoint, freshToken, scriptTaskId);
    }
    if (scriptTab === 'node') {
      return buildNodeCollectorScript(webhookEndpoint, freshToken, scriptTaskId);
    }
    return buildCurlCommand(webhookEndpoint, freshToken, scriptTaskId);
  }, [scriptTab, webhookEndpoint, freshToken, scriptTaskId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-[#64748B]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        正在加载自动盯盘与发现收件箱...
      </div>
    );
  }

  if (loadError || !overview) {
    return (
      <div className="rounded-md border border-[#FECACA] bg-white p-8 text-center">
        <p className="text-sm font-medium text-[#B91C1C]">{loadError || '无法加载监控数据'}</p>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="mt-4 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
        >
          重新加载
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Macro Operational Overview Card with Recharts PieChart */}
      <MonitorOverviewCard
        tasks={tasks}
        hits={hits}
        alerts={alerts}
        webhookReady={overview.webhookToken.hasToken}
        playwrightReady={overview.playwright.ready}
        onJumpInbox={() => {
          setSubTab('inbox');
          setInboxVerdictFilter('recommended');
        }}
        onJumpCredentials={() => setSubTab('credentials')}
        onGoToAlerts={onGoToAlerts}
      />

      {/* One-Sentence AI Task Creation Bar */}
      <section className="rounded-md border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              一句话 AI 创建自动盯盘任务
              {activeAiLabel && (
                <span className="ml-2 text-xs font-normal text-[#64748B]">
                  · 当前引擎：{activeAiLabel}
                </span>
              )}
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              直接用大白话描述想盯的闲鱼服务品类、预算上限和排除条件，AI 自动拆解为结构化监控规则与研判标准
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowTaskForm((v) => !v);
              setDraftError(null);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {showTaskForm ? '收起规则表单' : '手动新建任务'}
          </button>
        </div>

        <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="text"
            value={nlPrompt}
            onChange={(e) => setNlPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void handleAiGenerateDraft();
              }
            }}
            placeholder="例如：帮我盯闲鱼 150 元以内的 FastGPT 或 Dify 远程部署，排除纯教程和卖资料，优先真人技术卖家"
            className="min-w-0 flex-1 rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
          />
          <button
            type="button"
            disabled={draftingAi}
            onClick={() => void handleAiGenerateDraft()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
          >
            {draftingAi ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {draftingAi ? 'AI 拆解规则中...' : 'AI 生成监控规则'}
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
          <span>快捷场景：</span>
          {QUICK_PROMPTS.map((qp, idx) => (
            <React.Fragment key={qp.label}>
              {idx > 0 && (
                <span className="text-[#CBD5E1]" aria-hidden="true">
                  ·
                </span>
              )}
              <button
                type="button"
                disabled={draftingAi}
                onClick={() => void handleAiGenerateDraft(qp.prompt)}
                className="text-[#2563EB] hover:underline disabled:opacity-50"
              >
                {qp.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {draftError && (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{draftError}</span>
          </div>
        )}

        {/* Structured Task Confirmation Form */}
        {showTaskForm && (
          <form
            onSubmit={handleCreateTask}
            className="mt-4 space-y-4 border-t border-[#E2E8F0] pt-4"
          >
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155]">任务名称</label>
                <input
                  type="text"
                  required
                  value={taskForm.name}
                  onChange={(e) => setTaskForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="例如：FastGPT 远程部署盯盘"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155]">核心搜索关键词</label>
                <input
                  type="text"
                  required
                  value={taskForm.keyword}
                  onChange={(e) => setTaskForm((f) => ({ ...f, keyword: e.target.value }))}
                  placeholder="例如：FastGPT 远程部署"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-4">
                <label className="block text-xs font-medium text-[#334155]">归属服务类目</label>
                <select
                  value={taskForm.category}
                  onChange={(e) =>
                    setTaskForm((f) => ({ ...f, category: e.target.value as ServiceCategory }))
                  }
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  {SERVICE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3.5 md:grid-cols-12">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">最低价 (¥)</label>
                <input
                  type="number"
                  min="0"
                  value={taskForm.minPrice}
                  onChange={(e) => setTaskForm((f) => ({ ...f, minPrice: e.target.value }))}
                  placeholder="不限"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">最高价 (¥)</label>
                <input
                  type="number"
                  min="0"
                  value={taskForm.maxPrice}
                  onChange={(e) => setTaskForm((f) => ({ ...f, maxPrice: e.target.value }))}
                  placeholder="不限"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">限定地区</label>
                <input
                  type="text"
                  value={taskForm.region}
                  onChange={(e) => setTaskForm((f) => ({ ...f, region: e.target.value }))}
                  placeholder="全国不限"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-[#334155]">自动收入雷达分数线</label>
                <select
                  value={taskForm.autoImportScore}
                  onChange={(e) => setTaskForm((f) => ({ ...f, autoImportScore: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="0">不自动入库（仅进收件箱人工审）</option>
                  <option value="75">AI ≥ 75 分自动收入价格雷达</option>
                  <option value="80">AI ≥ 80 分自动收入价格雷达</option>
                  <option value="85">AI ≥ 85 分自动收入价格雷达</option>
                  <option value="90">AI ≥ 90 分自动收入价格雷达</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-[#334155]">服务端巡检间隔</label>
                <select
                  value={taskForm.intervalMinutes}
                  onChange={(e) => setTaskForm((f) => ({ ...f, intervalMinutes: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="15">每 15 分钟</option>
                  <option value="30">每 30 分钟</option>
                  <option value="60">每 60 分钟</option>
                  <option value="180">每 3 小时</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-[#334155]">
                  硬规则排除词（逗号分隔，命中即直接过滤）
                </label>
                <input
                  type="text"
                  value={taskForm.excludeKeywords}
                  onChange={(e) => setTaskForm((f) => ({ ...f, excludeKeywords: e.target.value }))}
                  placeholder="教程, 资料, 网盘, 引流"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-7">
                <label className="block text-xs font-medium text-[#334155]">
                  AI 研判与打分标准（0–100 分依据）
                </label>
                <input
                  type="text"
                  value={taskForm.aiCriteria}
                  onChange={(e) => setTaskForm((f) => ({ ...f, aiCriteria: e.target.value }))}
                  placeholder="描述什么商品算高价值商机、哪些隐形套路需要扣分"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={taskForm.freeShippingOnly}
                  onChange={(e) =>
                    setTaskForm((f) => ({ ...f, freeShippingOnly: e.target.checked }))
                  }
                  className="h-4 w-4 accent-[#0F172A]"
                />
                仅看包邮商品（实物类盯盘适用）
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowTaskForm(false)}
                  className="rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingTask}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                >
                  {savingTask && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  保存并启用任务
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0]">
        <div className="flex items-center gap-6">
          {[
            { id: 'tasks' as const, label: '监控任务', count: tasks.length },
            { id: 'inbox' as const, label: '发现收件箱', count: recommendedNewCount },
            { id: 'credentials' as const, label: '凭据与采集接入', count: accounts.length },
          ].map((tab) => {
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`relative pb-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'text-[#0F172A] after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-[#0F172A]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
                <span className="ml-1.5 font-mono text-xs tabular-nums text-[#64748B]">
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadOverview()}
          className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新数据
        </button>
      </div>

      {/* SUB-TAB 1: TASKS */}
      {subTab === 'tasks' && (
        <section className="space-y-3">
          {tasks.length === 0 ? (
            <div className="rounded-md border border-[#E2E8F0] bg-white px-6 py-12 text-center">
              <Radio className="mx-auto h-7 w-7 text-[#94A3B8]" />
              <p className="mt-3 text-sm font-medium text-[#0F172A]">还没有自动盯盘任务</p>
              <p className="mt-1 text-xs text-[#64748B]">
                在上方输入一句监控需求（或点击快捷场景），AI 将自动生成价格带、排除词与研判标准。
              </p>
            </div>
          ) : (
            tasks.map((task) => {
              const busy = busyTaskId === task.id;
              const isTesting = testingTaskId === task.id;
              const runNotice = runNoticeByTask[task.id];
              const priceBand =
                task.minPrice && task.maxPrice
                  ? `¥${task.minPrice}–¥${task.maxPrice}`
                  : task.maxPrice
                    ? `≤ ¥${task.maxPrice}`
                    : task.minPrice
                      ? `≥ ¥${task.minPrice}`
                      : '价格不限';

              return (
                <div
                  key={task.id}
                  className="rounded-md border border-[#E2E8F0] bg-white"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-sm font-semibold text-[#0F172A]">{task.name}</span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`font-medium ${
                            task.enabled ? 'text-[#16A34A]' : 'text-[#64748B]'
                          }`}
                        >
                          {task.enabled ? '运行中' : '已暂停'}
                        </span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-[#475569]">{task.category}</span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-[#334155]">{priceBand}</span>
                        {task.region && (
                          <>
                            <span className="text-[#CBD5E1]" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[#475569]">地区：{task.region}</span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#475569]">
                        <span>
                          关键词：<strong className="font-medium text-[#0F172A]">{task.keyword}</strong>
                        </span>
                        {task.excludeKeywords.length > 0 && (
                          <span>排除：{task.excludeKeywords.join(' / ')}</span>
                        )}
                        <span className="font-mono tabular-nums">
                          周期：每 {task.intervalMinutes} 分钟
                        </span>
                        <span className="font-mono tabular-nums">
                          {task.autoImportScore > 0
                            ? `AI ≥ ${task.autoImportScore} 分自动入库`
                            : '仅人工审核入库'}
                        </span>
                      </div>

                      {task.aiCriteria && (
                        <p className="text-xs leading-relaxed text-[#64748B]">
                          AI 标准：{task.aiCriteria}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[#64748B]">
                        <span className="font-mono tabular-nums">
                          累计捕获 {task.totalHits} 条 · AI 推荐 {task.recommendedHits} 条
                        </span>
                        {task.lastRunAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              最近更新 {formatDateTime(task.lastRunAt)}
                            </span>
                          </>
                        )}
                        {task.lastRunSummary && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{task.lastRunSummary}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openTestBench(task)}
                        className={`inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                          isTesting
                            ? 'border-[#0F172A] bg-[#0F172A] text-white'
                            : 'border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <FlaskConical className="h-3.5 w-3.5" />
                        AI 过滤实测
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRunTaskNow(task)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
                      >
                        {busy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        立即巡检
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleTask(task)}
                        className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
                      >
                        {task.enabled ? '暂停' : '启用'}
                      </button>

                      {confirmDeleteTaskId === task.id ? (
                        <div className="inline-flex items-center gap-1.5 text-xs">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteTask(task)}
                            className="rounded bg-[#DC2626] px-2.5 py-1.5 font-medium text-white hover:bg-[#B91C1C] whitespace-nowrap"
                          >
                            确认删除
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTaskId(null)}
                            className="text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteTaskId(task.id)}
                          className="p-1.5 text-[#94A3B8] hover:text-[#DC2626]"
                          aria-label="删除任务"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Run Feedback Banner */}
                  {runNotice && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 border-t px-5 py-2.5 text-xs ${
                        runNotice.ok
                          ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                      }`}
                    >
                      <span>{runNotice.text}</span>
                      {!runNotice.ok && (
                        <button
                          type="button"
                          onClick={() => setSubTab('credentials')}
                          className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          前往配置油猴 / Webhook 采集 →
                        </button>
                      )}
                    </div>
                  )}

                  {/* Inline AI Screening & Auto-Tracking Test Bench */}
                  {isTesting && testDraft && (
                    <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-[#0F172A]">
                            AI 筛选与自动追价实测台
                          </div>
                          <p className="mt-0.5 text-[11px] text-[#64748B]">
                            粘贴任意闲鱼商品文本/链接，立即验证该任务的硬规则过滤、AI 0–100 评分、已有竞品自动追价与外部消息推送全链路
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setTestDraft(buildSampleTestListing(task))}
                          className="text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          重新生成示例商品
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                        <div className="md:col-span-6">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            商品标题
                          </label>
                          <input
                            type="text"
                            value={testDraft.title}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, title: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            报价 (¥)
                          </label>
                          <input
                            type="number"
                            min="1"
                            value={testDraft.price}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, price: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            卖家昵称
                          </label>
                          <input
                            type="text"
                            value={testDraft.sellerName}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, sellerName: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-2">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            地区
                          </label>
                          <input
                            type="text"
                            value={testDraft.region}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, region: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                        <div className="md:col-span-4">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            热度/信用信号
                          </label>
                          <input
                            type="text"
                            value={testDraft.salesSignal}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, salesSignal: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                        <div className="md:col-span-8">
                          <label className="block text-[11px] font-medium text-[#334155]">
                            商品链接（若与雷达已有竞品相同，将自动追加一条价格走势点）
                          </label>
                          <input
                            type="text"
                            value={testDraft.sourceUrl}
                            onChange={(e) =>
                              setTestDraft((d) => (d ? { ...d, sourceUrl: e.target.value } : d))
                            }
                            className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#334155]">
                          商品正文描述
                        </label>
                        <textarea
                          rows={2}
                          value={testDraft.description}
                          onChange={(e) =>
                            setTestDraft((d) => (d ? { ...d, description: e.target.value } : d))
                          }
                          className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#334155]">
                          <input
                            type="checkbox"
                            checked={testDraft.sendNotifications}
                            onChange={(e) =>
                              setTestDraft((d) =>
                                d ? { ...d, sendNotifications: e.target.checked } : d
                              )
                            }
                            className="h-4 w-4 accent-[#0F172A]"
                          />
                          若 AI 判定推荐，同步触发已启用的外部推送通道
                        </label>

                        <button
                          type="button"
                          disabled={runningTestIngest}
                          onClick={() => void handleSubmitTestIngest(task)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                        >
                          {runningTestIngest ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="h-3.5 w-3.5" />
                          )}
                          {runningTestIngest ? 'AI 研判打分中...' : '提交 AI 研判并入库'}
                        </button>
                      </div>

                      {lastIngestSummary &&
                        lastIngestSummary.taskId === task.id &&
                        lastIngestSummary.result.hits[0] && (
                          <div className="rounded-md border border-[#E2E8F0] bg-white px-4 py-3 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-mono font-bold tabular-nums ${
                                    lastIngestSummary.result.hits[0].aiVerdict === 'recommended'
                                      ? 'text-[#16A34A]'
                                      : 'text-[#64748B]'
                                  }`}
                                >
                                  AI 评分 {lastIngestSummary.result.hits[0].aiScore} / 100
                                </span>
                                <span className="text-[#CBD5E1]" aria-hidden="true">
                                  ·
                                </span>
                                <span className="font-semibold text-[#0F172A]">
                                  {lastIngestSummary.result.hits[0].aiVerdict === 'recommended'
                                    ? '判定推荐'
                                    : '已过滤'}
                                </span>
                                {lastIngestSummary.result.priceUpdatedItems.length > 0 && (
                                  <span className="font-medium text-[#2563EB]">
                                    · 已自动追价更新已有竞品
                                  </span>
                                )}
                                {lastIngestSummary.result.autoImportedItems.length > 0 && (
                                  <span className="font-medium text-[#16A34A]">
                                    · 已自动收入价格雷达
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setInboxTaskFilter(task.id);
                                  setInboxVerdictFilter('all');
                                  setSubTab('inbox');
                                }}
                                className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                              >
                                去收件箱查看
                                <ArrowRight className="h-3 w-3" />
                              </button>
                            </div>
                            <div className="text-[#334155]">
                              研判理由：{lastIngestSummary.result.hits[0].aiReason}
                            </div>
                            {lastIngestSummary.result.hits[0].aiTip && (
                              <div className="text-[#64748B]">
                                建议：{lastIngestSummary.result.hits[0].aiTip}
                              </div>
                            )}
                          </div>
                        )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      )}

      {/* SUB-TAB 2: DISCOVERY INBOX */}
      {subTab === 'inbox' && (
        <section className="rounded-md border border-[#E2E8F0] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <select
                value={inboxTaskFilter}
                onChange={(e) => setInboxTaskFilter(e.target.value)}
                aria-label="按任务筛选"
                className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              >
                <option value="all">全部任务 ({hits.length})</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>

              <div className="inline-flex overflow-hidden rounded-md border border-[#CBD5E1]">
                {[
                  { id: 'recommended' as const, label: '仅看 AI 推荐' },
                  { id: 'all' as const, label: '全部判定' },
                  { id: 'filtered' as const, label: '已过滤' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setInboxVerdictFilter(opt.id)}
                    className={`px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                      inboxVerdictFilter === opt.id
                        ? 'bg-[#0F172A] text-white'
                        : 'bg-white text-[#475569] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <select
                value={inboxStatusFilter}
                onChange={(e) =>
                  setInboxStatusFilter(
                    e.target.value as 'active' | 'all' | 'linked' | 'ignored'
                  )
                }
                aria-label="按处理状态筛选"
                className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              >
                <option value="all">全部处理状态</option>
                <option value="active">待审核</option>
                <option value="linked">已入库 / 已自动追价</option>
                <option value="ignored">已忽略</option>
              </select>

              <select
                value={inboxEventFilter}
                onChange={(e) =>
                  setInboxEventFilter(e.target.value as 'all' | MonitorHitEventType)
                }
                aria-label="按变动事件筛选"
                className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              >
                <option value="all">全部变动事件</option>
                <option value="new">上新</option>
                <option value="price_down">降价</option>
                <option value="price_up">涨价</option>
                <option value="delisted">下架 / 疑似下架</option>
                <option value="relisted">重新上架</option>
              </select>
            </div>

            <span className="font-mono text-xs tabular-nums text-[#64748B]">
              当前显示 {filteredHits.length} 条
            </span>
          </div>

          {filteredHits.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-[#64748B]">
              当前筛选条件下暂无发现记录。你可以在「监控任务」中点击「AI 过滤实测」，或在「凭据与采集接入」中通过油猴脚本 / Webhook 推送闲鱼商品。
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filteredHits.map((hit) => {
                const busy = busyHitId === hit.id;
                const scoreColor =
                  hit.aiScore >= 75
                    ? 'text-[#16A34A]'
                    : hit.aiScore >= 50
                      ? 'text-[#D97706]'
                      : 'text-[#64748B]';
                const statusLabel =
                  hit.status === 'price_updated'
                    ? '已自动追价'
                    : hit.status === 'imported'
                      ? '已收入雷达'
                      : hit.status === 'ignored'
                        ? '已忽略'
                        : '待审核';
                const eventMeta = (() => {
                  switch (hit.lastEvent) {
                    case 'price_down':
                      return {
                        label:
                          typeof hit.previousPrice === 'number'
                            ? `降价 ¥${hit.previousPrice} → ¥${hit.price}`
                            : '降价',
                        className: 'font-mono font-semibold tabular-nums text-[#16A34A]',
                      };
                    case 'price_up':
                      return {
                        label:
                          typeof hit.previousPrice === 'number'
                            ? `涨价 ¥${hit.previousPrice} → ¥${hit.price}`
                            : '涨价',
                        className: 'font-mono font-semibold tabular-nums text-[#DC2626]',
                      };
                    case 'delisted':
                      return {
                        label: hit.aiTip?.includes('疑似下架') ? '疑似下架' : '已下架',
                        className: 'font-medium text-[#64748B]',
                      };
                    case 'relisted':
                      return {
                        label: '重新上架',
                        className: 'font-medium text-[#0891B2]',
                      };
                    case 'new':
                    default:
                      return {
                        label: '上新',
                        className: 'font-medium text-[#2563EB]',
                      };
                  }
                })();
                const safeExternalUrl =
                  hit.sourceUrl && /^https?:\/\//i.test(hit.sourceUrl) ? hit.sourceUrl : null;
                const pricePanelOpen = Boolean(expandedPriceHitIds[hit.id]);
                const pricePoints = hitPricesById[hit.id] || [];
                const adaptedPoints: PricePoint[] = pricePoints.map((p) => ({
                  id: p.id,
                  price: p.price,
                  recordedAt: p.recordedAt,
                  source: 'monitor',
                }));

                return (
                  <div
                    key={hit.id}
                    className={`flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-start lg:justify-between ${
                      hit.status === 'ignored' ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`font-mono font-bold tabular-nums ${scoreColor}`}>
                          AI {hit.aiScore} 分
                        </span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span
                          className={`font-medium ${
                            hit.aiVerdict === 'recommended' ? 'text-[#16A34A]' : 'text-[#64748B]'
                          }`}
                        >
                          {hit.aiVerdict === 'recommended' ? 'AI 推荐' : '已过滤'}
                        </span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-medium text-[#334155]">{statusLabel}</span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className={eventMeta.className}>{eventMeta.label}</span>
                        {hit.taskName && (
                          <>
                            <span className="text-[#CBD5E1]" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[#64748B]">{hit.taskName}</span>
                          </>
                        )}
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                          {formatDateTime(hit.lastEventAt || hit.capturedAt)}
                        </span>
                      </div>

                      <div className="flex items-start gap-2">
                        <h3 className="text-sm font-semibold text-[#0F172A] leading-snug">
                          {hit.title}
                        </h3>
                        {safeExternalUrl && (
                          <a
                            href={safeExternalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-0.5 shrink-0 text-[#64748B] hover:text-[#2563EB]"
                            title="打开商品原链接"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B]">
                        <span>卖家：{hit.sellerName}</span>
                        {hit.region && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{hit.region}</span>
                          </>
                        )}
                        {hit.salesSignal && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{hit.salesSignal}</span>
                          </>
                        )}
                      </div>

                      <div className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs space-y-1">
                        <div className="text-[#0F172A]">
                          <span className="font-medium text-[#334155]">AI 研判：</span>
                          {hit.aiReason || '已完成规则校验'}
                        </div>
                        {hit.aiTip && (
                          <div className="text-[#475569]">
                            <span className="font-medium text-[#334155]">行动建议：</span>
                            {hit.aiTip}
                          </div>
                        )}
                      </div>

                      {pricePanelOpen && (
                        <div className="rounded border border-[#E2E8F0] bg-white px-3.5 py-3 text-xs space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-[#0F172A]">
                              采集价格历史轨迹
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                              共 {pricePoints.length} 次变动记录
                            </span>
                          </div>
                          {loadingPriceHitIds[hit.id] ? (
                            <div className="flex items-center gap-1.5 py-3 text-[#64748B]">
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              正在加载价格轨迹...
                            </div>
                          ) : priceErrorByHitId[hit.id] ? (
                            <div className="text-[#B91C1C]">{priceErrorByHitId[hit.id]}</div>
                          ) : pricePoints.length === 0 ? (
                            <div className="text-[#64748B]">
                              暂无历史价格变动记录（仅捕获到当前价 ¥{hit.price}）。
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              {adaptedPoints.length >= 2 && (
                                <ItemTrendSparkline
                                  itemId={hit.id}
                                  itemTitle={hit.title}
                                  priceHistory={adaptedPoints}
                                  currentPrice={hit.price}
                                  targetPrice={0}
                                  alertEnabled={false}
                                  variant="card"
                                />
                              )}
                              <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
                                {pricePoints.map((pt) => (
                                  <div
                                    key={pt.id}
                                    className="flex items-center justify-between py-1.5 font-mono text-[11px] tabular-nums"
                                  >
                                    <span className="text-[#64748B]">
                                      {formatDateTime(pt.recordedAt)}
                                    </span>
                                    <div className="flex items-center gap-3">
                                      <span className="text-[#94A3B8]">
                                        {pt.source === 'webhook'
                                          ? 'Webhook'
                                          : pt.source === 'playwright'
                                            ? '定时巡检'
                                            : pt.source === 'manual'
                                              ? '手动测试'
                                              : '历史补齐'}
                                      </span>
                                      <span className="font-semibold text-[#0F172A]">
                                        ¥{pt.price}
                                      </span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right Price & Action Column */}
                    <div className="flex flex-row items-center justify-between gap-4 lg:flex-col lg:items-end lg:justify-start shrink-0">
                      <div className="text-left lg:text-right font-mono tabular-nums">
                        <div className="text-lg font-bold text-[#0F172A]">¥{hit.price}</div>
                        {hit.originalPrice && hit.originalPrice > hit.price ? (
                          <div className="text-[11px] text-[#94A3B8] line-through">
                            原价 ¥{hit.originalPrice}
                          </div>
                        ) : typeof hit.previousPrice === 'number' &&
                          hit.previousPrice !== hit.price ? (
                          <div className="text-[11px] text-[#64748B]">
                            上次 ¥{hit.previousPrice}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => void handleToggleHitPrices(hit.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
                        >
                          <History className="h-3 w-3" />
                          {pricePanelOpen ? '收起轨迹' : '价格历史'}
                        </button>
                        {hit.linkedItemId ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenItem(hit.linkedItemId!)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                            >
                              看价格走势
                              <ExternalLink className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onSendItemToWorkbench(hit.linkedItemId!)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#2563EB] hover:bg-[#F8FAFC] whitespace-nowrap"
                            >
                              <Layers className="h-3 w-3" />
                              去上架工坊
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleImportHit(hit, false)}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0F172A] px-3 py-1.5 font-medium text-white hover:bg-[#1E293B] disabled:opacity-45 whitespace-nowrap"
                            >
                              {busy && <Loader2 className="h-3 w-3 animate-spin" />}
                              收入价格雷达
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleImportHit(hit, true)}
                              className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#2563EB] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
                            >
                              <Layers className="h-3 w-3" />
                              收入并去工坊
                            </button>
                          </>
                        )}

                        {hit.status !== 'ignored' && !hit.linkedItemId && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSetHitStatus(hit, 'ignored')}
                            className="text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
                          >
                            忽略
                          </button>
                        )}
                        {hit.status === 'ignored' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSetHitStatus(hit, 'new')}
                            className="text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            恢复
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteHit(hit)}
                          className="p-1 text-[#94A3B8] hover:text-[#DC2626]"
                          aria-label="删除发现记录"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* SUB-TAB 3: CREDENTIALS & COLLECTOR SCRIPTS */}
      {subTab === 'credentials' && (
        <div className="space-y-6">
          {/* A. Webhook Token & Collector Scripts */}
          <section className="rounded-md border border-[#E2E8F0] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  <Webhook className="h-4 w-4" />
                  专属 Webhook 入库令牌与本地 / 浏览器采集脚本
                </div>
                <p className="mt-1 text-xs text-[#64748B]">
                  使用你本机浏览器油猴脚本、本地 Node 采集代理，或直接将开源 ai-goofish-monitor 的 Webhook 指向下方接口，无需服务器过滑块验证码即可 24 小时向价脉雷达输送商品并触发 AI 筛选与自动追价。
                </p>
              </div>

              <button
                type="button"
                disabled={rotatingToken}
                onClick={() => void handleRotateToken()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
              >
                {rotatingToken ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" />
                )}
                {overview.webhookToken.hasToken ? '重置入库令牌' : '生成专属入库令牌'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-7">
                <div className="text-[11px] font-medium text-[#64748B]">Webhook 入库接口地址</div>
                <div className="mt-1 flex items-center gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 font-mono text-xs text-[#0F172A]">
                  <span className="truncate flex-1">{webhookEndpoint}</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('endpoint', webhookEndpoint)}
                    className="inline-flex shrink-0 items-center gap-1 text-[#2563EB] hover:underline whitespace-nowrap"
                  >
                    {copiedKey === 'endpoint' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    复制
                  </button>
                </div>
              </div>

              <div className="md:col-span-5">
                <div className="text-[11px] font-medium text-[#64748B]">当前令牌状态</div>
                <div className="mt-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs text-[#334155]">
                  {overview.webhookToken.hasToken ? (
                    <span className="font-mono tabular-nums">
                      前缀 {overview.webhookToken.tokenPrefix}…
                      {overview.webhookToken.lastUsedAt
                        ? ` · 最近推送 ${formatDateTime(overview.webhookToken.lastUsedAt)}`
                        : ' · 尚未接收推送'}
                    </span>
                  ) : (
                    <span className="text-[#64748B]">尚未生成（点击右上角按钮立即生成）</span>
                  )}
                </div>
              </div>
            </div>

            {freshToken && (
              <div className="rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-4 py-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#15803D]">
                    新令牌已生成（仅本次完整显示，下方脚本已自动注入该令牌）
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyText('token', freshToken)}
                    className="inline-flex items-center gap-1 font-medium text-[#15803D] hover:underline whitespace-nowrap"
                  >
                    {copiedKey === 'token' ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    复制令牌
                  </button>
                </div>
                <div className="break-all font-mono text-[11px] text-[#166534]">{freshToken}</div>
              </div>
            )}

            {/* Script Generator Tabs */}
            <div className="pt-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex overflow-hidden rounded-md border border-[#CBD5E1]">
                  {[
                    { id: 'tampermonkey' as const, label: '油猴浏览器脚本（推荐）' },
                    { id: 'node' as const, label: '本地 Node 推送代理' },
                    { id: 'curl' as const, label: 'Webhook / cURL 接入' },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setScriptTab(st.id)}
                      className={`px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                        scriptTab === st.id
                          ? 'bg-[#0F172A] text-white'
                          : 'bg-white text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={scriptTaskId}
                    onChange={(e) => setScriptTaskId(e.target.value)}
                    aria-label="脚本默认绑定的监控任务"
                    className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  >
                    <option value="">自动匹配第一个启用任务</option>
                    {tasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        绑定任务：{t.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => void handleCopyText('script', currentScriptText)}
                    className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                  >
                    {copiedKey === 'script' ? (
                      <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    复制代码
                  </button>

                  {scriptTab !== 'curl' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleDownloadFile(
                          scriptTab === 'tampermonkey'
                            ? 'jiamai-goofish-collector.user.js'
                            : 'goofish-push-agent.mjs',
                          currentScriptText
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      下载脚本
                    </button>
                  )}
                </div>
              </div>

              <pre className="max-h-72 overflow-auto rounded-md border border-[#E2E8F0] bg-[#0F172A] p-4 font-mono text-[11px] leading-relaxed text-[#E2E8F0]">
                <code>{currentScriptText}</code>
              </pre>
            </div>
          </section>

          {/* A2. Recent Async Ingest Jobs */}
          <section className="rounded-md border border-[#E2E8F0] bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
              <div>
                <div className="text-sm font-semibold text-[#0F172A]">
                  最近异步入库任务（Webhook 后台队列）
                </div>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  单次 Webhook 推送默认立即返回 202 并写入 PostgreSQL 队列由后台串行研判，支持最多 200 条/批；油猴脚本默认使用 <span className="font-mono">?mode=sync</span> 实时返回。
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadOverview()}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <RefreshCw className="h-3 w-3" />
                刷新队列
              </button>
            </div>

            {recentJobs.length === 0 ? (
              <div className="py-2 text-xs text-[#64748B]">
                暂无异步入库任务记录。通过 Node 推送代理或外部 Webhook 推送后，队列执行状态会显示在此处。
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0]">
                {recentJobs.map((job) => {
                  const jobStatusMeta =
                    job.status === 'done'
                      ? { label: '已完成', className: 'text-[#16A34A]' }
                      : job.status === 'running'
                        ? { label: '处理中', className: 'text-[#2563EB]' }
                        : job.status === 'failed'
                          ? { label: '失败', className: 'text-[#DC2626]' }
                          : { label: '排队中', className: 'text-[#D97706]' };
                  return (
                    <div
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`font-semibold ${jobStatusMeta.className}`}>
                            {jobStatusMeta.label}
                          </span>
                          <span className="text-[#CBD5E1]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-medium text-[#0F172A]">
                            {job.taskName || job.taskId.slice(0, 8)}
                          </span>
                          <span className="text-[#CBD5E1]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-[#475569]">
                            {job.itemCount} 条
                          </span>
                          <span className="text-[#CBD5E1]" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-[11px] text-[#94A3B8]">
                            #{job.id.slice(0, 8)}
                          </span>
                        </div>
                        {job.result ? (
                          <div className="font-mono text-[11px] tabular-nums text-[#64748B]">
                            处理 {job.result.processed} · 推荐 {job.result.recommended} · 过滤{' '}
                            {job.result.filtered} · 追价 {job.result.priceUpdated} · 复用缓存{' '}
                            {job.result.skippedAiCount}
                            {job.result.delistedCount > 0
                              ? ` · 疑似下架 ${job.result.delistedCount}`
                              : ''}
                          </div>
                        ) : job.error ? (
                          <div className="text-[11px] text-[#B91C1C]">{job.error}</div>
                        ) : null}
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-[#94A3B8] shrink-0">
                        {formatDateTime(job.finishedAt || job.createdAt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* B. Encrypted Xianyu Account Cookie Vault */}
          <section className="rounded-md border border-[#E2E8F0] bg-white p-5 space-y-4">
            <div className="border-b border-[#E2E8F0] pb-3.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                闲鱼账号 Cookie 加密保险箱
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                用于服务端 Playwright 定时巡检或代理轮换；Cookie 与代理地址在写入 PostgreSQL 前全部经过 AES-256-GCM 加密，界面仅展示脱敏摘要。
              </p>
            </div>

            <form onSubmit={handleSaveAccount} className="grid grid-cols-1 gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-[#334155]">账号备注</label>
                <input
                  type="text"
                  value={accLabel}
                  onChange={(e) => setAccLabel(e.target.value)}
                  placeholder="例如：主号 / 备用小号"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-5">
                <label className="block text-xs font-medium text-[#334155]">
                  闲鱼网页版 Cookie（从浏览器 DevTools 复制）
                </label>
                <input
                  type="password"
                  required
                  value={accCookie}
                  onChange={(e) => setAccCookie(e.target.value)}
                  placeholder="cna=...; _tb_token_=...; cookie2=..."
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">代理地址（选填）</label>
                <input
                  type="text"
                  value={accProxy}
                  onChange={(e) => setAccProxy(e.target.value)}
                  placeholder="http://ip:port"
                  className="mt-1 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <div className="flex items-end md:col-span-2">
                <button
                  type="submit"
                  disabled={savingAcc}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[#0F172A] px-3 py-2 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
                >
                  {savingAcc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  加密保存
                </button>
              </div>
            </form>

            {accError && (
              <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                {accError}
              </div>
            )}

            {accounts.length === 0 ? (
              <div className="py-4 text-xs text-[#64748B]">
                暂无保存的闲鱼账号凭据。若仅使用上方油猴脚本或本地推送代理，无需在此录入 Cookie。
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0] rounded-md border border-[#E2E8F0]">
                {accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#0F172A]">{acc.label}</span>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          Cookie: {acc.cookieMasked}
                        </span>
                        {acc.proxyUrlMasked && (
                          <>
                            <span className="text-[#CBD5E1]" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-[11px] text-[#64748B]">
                              代理: {acc.proxyUrlMasked}
                            </span>
                          </>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#94A3B8]">
                        更新于 {formatDateTime(acc.updatedAt)}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={deletingAccId === acc.id}
                      onClick={() => void handleDeleteAccount(acc.id)}
                      className="p-1 text-[#94A3B8] hover:text-[#DC2626] disabled:opacity-40"
                      aria-label="删除账号凭据"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* C. Server-side Playwright Capability Status */}
          <section className="rounded-md border border-[#E2E8F0] bg-white px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                  {overview.playwright.ready ? (
                    <CheckCircle2 className="h-4 w-4 text-[#16A34A]" />
                  ) : (
                    <AlertCircle className="h-4 w-4 text-[#D97706]" />
                  )}
                  服务端 Playwright 无人值守巡检状态：
                  <span
                    className={
                      overview.playwright.ready ? 'text-[#16A34A]' : 'text-[#475569]'
                    }
                  >
                    {overview.playwright.ready ? '已就绪' : '未启用（当前使用 Webhook / 油猴采集模式）'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#64748B]">{overview.playwright.message}</p>
              </div>
              <div className="font-mono text-[11px] text-[#64748B] shrink-0">
                ENABLE_PLAYWRIGHT_MONITOR={String(overview.playwright.enabledByEnv)} · playwright=
                {overview.playwright.playwrightInstalled ? 'installed' : 'not-installed'}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
