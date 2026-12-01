import type {
  AiProviderConfigPublic,
  AiProviderTestResult,
  CompetitorItem,
  CopyBreakdown,
  MonitorAccountPublic,
  MonitorHit,
  MonitorHitPricePoint,
  MonitorIngestItemInput,
  MonitorIngestResult,
  MonitorOverviewData,
  MonitorTask,
  MonitorTaskDraft,
  MyListingDraft,
  MyServiceTier,
  NotificationChannelPublic,
  NotificationChannelType,
  ParsedListingResult,
  Platform,
  PriceAlertEvent,
  PriceDecisionAdvice,
  ServiceCategory,
  ServiceTier,
  StoreData,
  WebhookTokenPublic,
} from '../types';
import { auth } from './firebase';
import { getLocalBearerToken, type LocalAuthSession } from './localAuth';

export const SERVICE_CATEGORIES: ServiceCategory[] = [
  'FastGPT',
  'Dify',
  'Ollama本地大模型',
  'Docker排错',
  'AI编程环境',
  '综合远程排错',
];

export function platformLabel(platform: Platform): string {
  return platform === 'xiaohongshu' ? '小红书' : '闲鱼';
}

export function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}-${day}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}

export function calcItemPriceStats(item: CompetitorItem) {
  const prices = item.priceHistory.map((p) => p.price);
  const first = prices[0] ?? item.currentPrice;
  const min = prices.length ? Math.min(...prices) : item.currentPrice;
  const max = prices.length ? Math.max(...prices) : item.currentPrice;
  const changeAmount = item.currentPrice - first;
  const changePercent = first > 0 ? Number(((changeAmount / first) * 100).toFixed(1)) : 0;
  const isAtOrBelowTarget =
    item.alertConfig.enabled && item.currentPrice <= item.alertConfig.targetPrice;
  const distanceToTarget = item.currentPrice - item.alertConfig.targetPrice;

  return {
    first,
    min,
    max,
    changeAmount,
    changePercent,
    isAtOrBelowTarget,
    distanceToTarget,
  };
}

export function getBrowserNotificationStatus(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function sendBrowserNotification(title: string, body: string): boolean {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }
  try {
    new Notification(title, {
      body,
      tag: `jiamai-alert-${Date.now()}`,
    });
    return true;
  } catch {
    return false;
  }
}

async function waitForServerReady(maxWaitMs = 18000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const probe = await fetch('/api/health', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const ct = probe.headers.get('content-type') || '';
      if (probe.ok && ct.includes('application/json')) {
        return true;
      }
    } catch {
      // Server still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return false;
}

async function apiFetch<T>(url: string, options?: RequestInit, allowBootRetry = true): Promise<T> {
  const localToken = getLocalBearerToken();
  const token = localToken || (auth?.currentUser ? await auth.currentUser.getIdToken() : null);
  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};

  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
      ...(options?.headers || {}),
    },
    ...options,
  });
  const text = await res.text();
  let data: Record<string, unknown> | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const errMsg = typeof data?.error === 'string' ? data.error : `请求失败 (${res.status})`;
    throw new Error(errMsg);
  }
  if (!data) {
    const contentType = res.headers.get('content-type') || 'unknown';
    if (contentType.includes('text/html')) {
      const titleMatch = text.match(/<title[^>]*>([^<]+)<\/title>/i);
      const htmlTitle = titleMatch ? titleMatch[1].trim() : '';
      const isStartingServer =
        /starting server|booting|waking up/i.test(htmlTitle) ||
        /starting server/i.test(text.slice(0, 1500));

      if (isStartingServer && allowBootRetry) {
        const ready = await waitForServerReady(18000);
        if (ready) {
          return apiFetch<T>(url, options, false);
        }
        throw new Error('预览服务正在冷启动恢复中，请等待 3–5 秒后再点击重试。');
      }

      if (res.redirected) {
        throw new Error(
          `当前预览/访问会话已过期，接口请求被代理重定向至网页${htmlTitle ? `（${htmlTitle}）` : ''}，请直接刷新浏览器页面后重试。`
        );
      }
      throw new Error(
        `服务端返回了网页而非接口数据（HTTP ${res.status}${htmlTitle ? ` · ${htmlTitle}` : ''}），可能是预览会话过期或尚未重新发布最新服务，请刷新页面或重新发布应用后重试。`
      );
    }
    throw new Error(
      `服务端返回了非 JSON 响应（HTTP ${res.status}, ${contentType}），请刷新页面或重新发布应用后重试。`
    );
  }
  return data as T;
}

export const api = {
  registerLocal: (payload: { username: string; password: string; displayName?: string }) =>
    apiFetch<LocalAuthSession>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  loginLocal: (payload: { username: string; password: string }) =>
    apiFetch<LocalAuthSession>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getStore: () => apiFetch<StoreData>('/api/store'),

  importStore: (payload: StoreData) =>
    apiFetch<StoreData>('/api/store/import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  clearSeedData: () =>
    apiFetch<{ store: StoreData; removedItems: number }>('/api/store/clear-seed', {
      method: 'POST',
    }),

  createItem: (payload: {
    platform: Platform;
    title: string;
    sellerName: string;
    category: ServiceCategory;
    sourceUrl: string;
    currentPrice: number;
    originalPrice?: number;
    salesSignal?: string;
    serviceTiers: ServiceTier[];
    description: string;
    alertConfig: { enabled: boolean; targetPrice: number; dropPercentThreshold: number };
    copyBreakdown?: Omit<CopyBreakdown, 'analyzedAt'>;
    source?: 'manual' | 'ai_capture';
    initialNote?: string;
  }) =>
    apiFetch<{ item: CompetitorItem; triggeredAlert: PriceAlertEvent | null }>('/api/items', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateItem: (id: string, patch: Partial<CompetitorItem>) =>
    apiFetch<{ item: CompetitorItem }>(`/api/items/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteItem: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/items/${id}`, {
      method: 'DELETE',
    }),

  recordPrice: (
    id: string,
    payload: { price: number; note?: string; source?: 'manual' | 'ai_capture' }
  ) =>
    apiFetch<{ item: CompetitorItem; triggeredAlert: PriceAlertEvent | null }>(
      `/api/items/${id}/prices`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  markAlertRead: (id: string) =>
    apiFetch<{ alert: PriceAlertEvent }>(`/api/alerts/${id}/read`, {
      method: 'PATCH',
    }),

  markAllAlertsRead: () =>
    apiFetch<{ alerts: PriceAlertEvent[] }>('/api/alerts/read-all', {
      method: 'PATCH',
    }),

  deleteAlert: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/alerts/${id}`, {
      method: 'DELETE',
    }),

  saveDraft: (draft: Omit<MyListingDraft, 'updatedAt'>) =>
    apiFetch<{ draft: MyListingDraft }>('/api/drafts', {
      method: 'POST',
      body: JSON.stringify(draft),
    }),

  deleteDraft: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/drafts/${id}`, {
      method: 'DELETE',
    }),

  parseListingAI: (payload: {
    rawText?: string;
    sourceUrl?: string;
    imageBase64?: string;
    imageMimeType?: string;
  }) =>
    apiFetch<{ parsed: ParsedListingResult; engine?: string }>('/api/ai/parse-listing', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeCopyAI: (itemId: string) =>
    apiFetch<{ item: CompetitorItem; breakdown: CopyBreakdown }>('/api/ai/analyze-copy', {
      method: 'POST',
      body: JSON.stringify({ itemId }),
    }),

  generateListingAI: (payload: {
    platform: Platform;
    coreFocus: string;
    extraEdge: string;
    tiers: MyServiceTier[];
    referencedItemIds: string[];
  }) =>
    apiFetch<{
      generated: {
        titleOptions: string[];
        description: string;
        preOrderNotice: string;
        autoReplyScript: string;
        tags: string[];
      };
    }>('/api/ai/generate-listing', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPriceDecisionAdvice: (itemId: string) =>
    apiFetch<{ advice: PriceDecisionAdvice }>('/api/ai/decision-advice', {
      method: 'POST',
      body: JSON.stringify({ itemId }),
    }),

  getAiConfig: () => apiFetch<{ config: AiProviderConfigPublic }>('/api/ai-config'),

  saveAiConfig: (payload: {
    enabled: boolean;
    providerName: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
    clearApiKey?: boolean;
  }) =>
    apiFetch<{ config: AiProviderConfigPublic }>('/api/ai-config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testAiConfig: (payload: {
    providerName: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
  }) =>
    apiFetch<{ result: AiProviderTestResult }>('/api/ai-config/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteAiConfig: () =>
    apiFetch<{ config: AiProviderConfigPublic }>('/api/ai-config', {
      method: 'DELETE',
    }),

  // ---------- Goofish Auto-Monitor ----------
  getMonitorOverview: () => apiFetch<MonitorOverviewData>('/api/monitor/overview'),

  aiDraftMonitorTask: (prompt: string) =>
    apiFetch<{ draft: MonitorTaskDraft }>('/api/monitor/tasks/ai-draft', {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    }),

  createMonitorTask: (payload: {
    name: string;
    naturalPrompt?: string;
    keyword: string;
    category: ServiceCategory;
    minPrice?: number;
    maxPrice?: number;
    region?: string;
    freeShippingOnly?: boolean;
    excludeKeywords?: string[];
    aiCriteria?: string;
    autoImportScore?: number;
    intervalMinutes?: number;
    enabled?: boolean;
  }) =>
    apiFetch<{ task: MonitorTask }>('/api/monitor/tasks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMonitorTask: (
    id: string,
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
    }>
  ) =>
    apiFetch<{ task: MonitorTask }>(`/api/monitor/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteMonitorTask: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/monitor/tasks/${id}`, {
      method: 'DELETE',
    }),

  runMonitorTask: (id: string) =>
    apiFetch<{ ok: boolean; message: string; ingestResult?: MonitorIngestResult }>(
      `/api/monitor/tasks/${id}/run`,
      { method: 'POST' }
    ),

  testIngestMonitorTask: (
    id: string,
    payload: { items: MonitorIngestItemInput[]; runAi?: boolean; sendNotifications?: boolean }
  ) =>
    apiFetch<{ result: MonitorIngestResult }>(`/api/monitor/tasks/${id}/ingest-test`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  importMonitorHit: (hitId: string) =>
    apiFetch<{
      item: CompetitorItem;
      triggeredAlert: PriceAlertEvent | null;
      hit: MonitorHit | null;
    }>(`/api/monitor/hits/${hitId}/import`, { method: 'POST' }),

  updateMonitorHitStatus: (hitId: string, status: 'new' | 'ignored') =>
    apiFetch<{ hit: MonitorHit }>(`/api/monitor/hits/${hitId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  getMonitorHitPrices: (hitId: string) =>
    apiFetch<{ points: MonitorHitPricePoint[] }>(`/api/monitor/hits/${hitId}/prices`),

  deleteMonitorHit: (hitId: string) =>
    apiFetch<{ ok: boolean }>(`/api/monitor/hits/${hitId}`, {
      method: 'DELETE',
    }),

  createMonitorAccount: (payload: { label: string; cookieRaw: string; proxyUrl?: string }) =>
    apiFetch<{ account: MonitorAccountPublic }>('/api/monitor/accounts', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteMonitorAccount: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/monitor/accounts/${id}`, {
      method: 'DELETE',
    }),

  rotateMonitorWebhookToken: () =>
    apiFetch<{ token: string; meta: WebhookTokenPublic }>('/api/monitor/webhook-token/rotate', {
      method: 'POST',
    }),

  // ---------- Multi-Channel Notification Channels ----------
  getNotificationChannels: () =>
    apiFetch<{ channels: NotificationChannelPublic[] }>('/api/notifications/channels'),

  createNotificationChannel: (payload: {
    type: NotificationChannelType;
    name: string;
    targetUrl: string;
    secret?: string;
    enabled?: boolean;
    notifyOnPriceDrop?: boolean;
    notifyOnMonitorHit?: boolean;
  }) =>
    apiFetch<{ channel: NotificationChannelPublic }>('/api/notifications/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateNotificationChannel: (
    id: string,
    patch: Partial<{
      name: string;
      targetUrl: string;
      secret: string;
      enabled: boolean;
      notifyOnPriceDrop: boolean;
      notifyOnMonitorHit: boolean;
    }>
  ) =>
    apiFetch<{ channel: NotificationChannelPublic }>(`/api/notifications/channels/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteNotificationChannel: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/notifications/channels/${id}`, {
      method: 'DELETE',
    }),

  testNotificationChannel: (id: string) =>
    apiFetch<{
      delivery: { ok: boolean; httpStatus?: number; message: string };
      channels: NotificationChannelPublic[];
    }>(`/api/notifications/channels/${id}/test`, {
      method: 'POST',
    }),
};
