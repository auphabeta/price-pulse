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
  source: 'manual' | 'ai_capture' | 'seed';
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


