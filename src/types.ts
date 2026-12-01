export type Platform = 'xiaohongshu' | 'xianyu';

export type ServiceCategory =
  | 'FastGPT'
  | 'Dify'
  | 'Ollama本地大模型'
  | 'Docker排错'
  | 'AI编程环境'
  | '综合远程排错';

export interface ServiceTier {
  name: string;
  price: number;
  scope: string;
}

export interface PricePoint {
  id: string;
  price: number;
  recordedAt: string; // ISO date string
  note?: string;
  source: 'manual' | 'ai_capture' | 'seed' | 'monitor';
}

export interface CopyBreakdown {
  painHooks: string[];
  deliveryGuarantees: string[];
  antiDisputeClauses: string[];
  conversionTriggers: string[];
  differentiationGap: string;
  analyzedAt: string;
}

export interface AlertConfig {
  enabled: boolean;
  targetPrice: number;
  dropPercentThreshold: number; // e.g., 15 means alert if single drop >= 15%
}

export interface CompetitorItem {
  id: string;
  platform: Platform;
  title: string;
  sellerName: string;
  category: ServiceCategory;
  sourceUrl: string;
  currentPrice: number;
  originalPrice?: number;
  salesSignal?: string; // e.g., "186人想要 / 42条好评"
  serviceTiers: ServiceTier[];
  description: string;
  priceHistory: PricePoint[];
  alertConfig: AlertConfig;
  copyBreakdown?: CopyBreakdown;
  createdAt: string;
  updatedAt: string;
}

export interface PriceAlertEvent {
  id: string;
  itemId: string;
  itemTitle: string;
  platform: Platform;
  previousPrice: number;
  newPrice: number;
  targetPrice: number;
  dropPercent: number;
  reason: string;
  triggeredAt: string;
  read: boolean;
}

export interface MyServiceTier {
  id: string;
  name: string;
  price: number;
  duration: string;
  scope: string;
  guarantee: string;
}

export interface MyListingDraft {
  id: string;
  platform: Platform;
  titleOptions: string[];
  selectedTitle: string;
  description: string;
  preOrderNotice: string;
  autoReplyScript: string;
  tags: string[];
  tiers: MyServiceTier[];
  referencedItemIds: string[];
  updatedAt: string;
}

export interface StoreData {
  items: CompetitorItem[];
  alerts: PriceAlertEvent[];
  drafts: MyListingDraft[];
}

export interface ParsedListingResult {
  platform: Platform;
  title: string;
  sellerName: string;
  category: ServiceCategory;
  currentPrice: number;
  originalPrice?: number;
  salesSignal?: string;
  serviceTiers: ServiceTier[];
  description: string;
  copyBreakdown: Omit<CopyBreakdown, 'analyzedAt'>;
}

export type DecisionAction = '立即入手' | '观望' | '等待反弹';

export interface PriceDecisionAdvice {
  itemId: string;
  itemTitle: string;
  action: DecisionAction;
  timingSignal: string;
  summary: string;
  rationale: string[];
  suggestedNextMove: string;
  metrics: {
    currentPrice: number;
    targetPrice: number;
    itemHistoricalLow: number;
    itemHistoricalHigh: number;
    itemVolatilityPct: number;
    marketAvgVolatilityPct: number;
    marketMedianPrice: number;
    recentChangePct: number;
  };
  generatedAt: string;
}

export interface AiProviderConfigPublic {
  enabled: boolean;
  providerName: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  updatedAt: string | null;
}

export interface AiProviderTestResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  replyPreview: string;
  pingEndpoint?: string;
  httpStatus?: number;
  availableModelsCount?: number;
  modelWarning?: string;
}

// ---------- Goofish Auto-Monitor & Multi-Channel Notifications ----------

export type MonitorHitVerdict = 'recommended' | 'filtered' | 'pending';
export type MonitorHitStatus = 'new' | 'imported' | 'ignored' | 'price_updated';
export type MonitorHitEventType = 'new' | 'price_down' | 'price_up' | 'delisted' | 'relisted';
export type MonitorHitPriceSource = 'playwright' | 'webhook' | 'manual';
export type MonitorIngestJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface MonitorTask {
  id: string;
  name: string;
  naturalPrompt: string;
  keyword: string;
  category: ServiceCategory;
  minPrice?: number;
  maxPrice?: number;
  region?: string;
  freeShippingOnly: boolean;
  excludeKeywords: string[];
  aiCriteria: string;
  autoImportScore: number; // 0 means disabled; >= 60 means auto-import when AI score >= threshold
  intervalMinutes: number;
  enabled: boolean;
  criteriaVersion: number;
  lastRunAt: string | null;
  lastRunSummary: string;
  totalHits: number;
  recommendedHits: number;
  createdAt: string;
  updatedAt: string;
}

export interface MonitorTaskDraft {
  name: string;
  keyword: string;
  category: ServiceCategory;
  minPrice?: number;
  maxPrice?: number;
  region?: string;
  freeShippingOnly: boolean;
  excludeKeywords: string[];
  aiCriteria: string;
  autoImportScore: number;
  intervalMinutes: number;
}

export interface MonitorHit {
  id: string;
  taskId: string;
  taskName?: string;
  externalId: string;
  platform: Platform;
  title: string;
  sellerName: string;
  price: number;
  originalPrice?: number;
  previousPrice?: number;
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
  capturedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastEvent: MonitorHitEventType;
  lastEventAt: string;
  missCount: number;
  criteriaVersion: number;
}

export interface MonitorHitPricePoint {
  id: string;
  hitId: string;
  price: number;
  recordedAt: string;
  source: MonitorHitPriceSource;
}

export interface MonitorIngestJobResultSummary {
  processed: number;
  recommended: number;
  filtered: number;
  newCount: number;
  priceChanged: number;
  delistedCount: number;
  priceUpdated: number;
  autoImported: number;
  skippedAiCount: number;
  notificationsSent: number;
}

export interface MonitorIngestJobSummary {
  id: string;
  taskId: string;
  taskName?: string;
  itemCount: number;
  status: MonitorIngestJobStatus;
  attempts: number;
  result: MonitorIngestJobResultSummary | null;
  error: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface MonitorAccountPublic {
  id: string;
  label: string;
  cookieMasked: string;
  proxyUrlMasked: string;
  status: 'active' | 'unverified' | 'expired';
  lastCheckedAt: string | null;
  updatedAt: string;
}

export type NotificationChannelType = 'wecom' | 'dingtalk' | 'feishu' | 'bark' | 'webhook';

export interface NotificationChannelPublic {
  id: string;
  type: NotificationChannelType;
  name: string;
  targetMasked: string;
  hasSecret: boolean;
  enabled: boolean;
  notifyOnPriceDrop: boolean;
  notifyOnMonitorHit: boolean;
  lastStatus: 'idle' | 'ok' | 'error';
  lastError: string;
  lastSentAt: string | null;
  updatedAt: string;
}

export interface WebhookTokenPublic {
  hasToken: boolean;
  tokenPrefix: string;
  lastUsedAt: string | null;
  updatedAt: string | null;
}

export interface PlaywrightCapabilityStatus {
  enabledByEnv: boolean;
  playwrightInstalled: boolean;
  ready: boolean;
  message: string;
}

export interface MonitorOverviewData {
  tasks: MonitorTask[];
  hits: MonitorHit[];
  accounts: MonitorAccountPublic[];
  webhookToken: WebhookTokenPublic;
  playwright: PlaywrightCapabilityStatus;
  recentJobs: MonitorIngestJobSummary[];
}

export interface MonitorIngestItemInput {
  externalId?: string;
  platform?: Platform;
  title: string;
  sellerName?: string;
  price: number;
  originalPrice?: number;
  region?: string;
  salesSignal?: string;
  sourceUrl?: string;
  description?: string;
  freeShipping?: boolean;
  status?: 'on_sale' | 'delisted' | 'sold';
}

export interface MonitorIngestResult {
  processed: number;
  recommended: number;
  filtered: number;
  newCount: number;
  priceChanged: number;
  delistedCount: number;
  skippedAiCount: number;
  priceUpdatedItems: CompetitorItem[];
  autoImportedItems: CompetitorItem[];
  triggeredAlerts: PriceAlertEvent[];
  hits: MonitorHit[];
  notificationsSent: number;
}



