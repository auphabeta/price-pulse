import type { CompetitorItem } from '../types';

export type RadarDimensionKey =
  | 'responseSpeed'
  | 'troubleshootingComplexity'
  | 'priceCompetitiveness'
  | 'deliveryAssurance'
  | 'tierDepth';

export interface RadarDimensionMeta {
  key: RadarDimensionKey;
  label: string;
  shortLabel: string;
  description: string;
}

export const RADAR_DIMENSIONS: RadarDimensionMeta[] = [
  {
    key: 'responseSpeed',
    label: '响应速度',
    shortLabel: '响应速度',
    description: '基于文案中的远程时效、加急响应与在线时段承诺',
  },
  {
    key: 'troubleshootingComplexity',
    label: '排错复杂程度',
    shortLabel: '排错复杂度',
    description: '基于覆盖的技术栈深度（Docker/GPU/向量库/网络代理等）',
  },
  {
    key: 'priceCompetitiveness',
    label: '价格竞争力',
    shortLabel: '价格竞争力',
    description: '基于当前报价与库内市场中位价及降价幅度的相对优势',
  },
  {
    key: 'deliveryAssurance',
    label: '交付保障力',
    shortLabel: '交付保障',
    description: '基于验收标准、售后兜底与防扯皮边界条款完整度',
  },
  {
    key: 'tierDepth',
    label: '套餐阶梯深度',
    shortLabel: '套餐阶梯',
    description: '基于 SKU 档位分层与从低价引流到高客单的转化设计',
  },
];

export interface CompetitorScoreProfile {
  itemId: string;
  scores: Record<RadarDimensionKey, number>;
  compositeScore: number;
  signals: Record<RadarDimensionKey, string>;
}

export interface PricingStrategyInsights {
  marketMedianPrice: number;
  marketMinPrice: number;
  marketMaxPrice: number;
  recommendedEntryPrice: number;
  recommendedCorePrice: number;
  recommendedProPrice: number;
  weakestCompetitorDimension: RadarDimensionMeta;
  weakestCompetitorAvg: number;
  strongestCompetitorDimension: RadarDimensionMeta;
  strongestCompetitorAvg: number;
  myPositionLabel: string;
  actionableAdvice: string[];
}

function clampScore(value: number): number {
  return Math.max(20, Math.min(98, Math.round(value)));
}

function countKeywordMatches(text: string, rules: Array<{ pattern: RegExp; weight: number }>): number {
  return rules.reduce((sum, rule) => (rule.pattern.test(text) ? sum + rule.weight : sum), 0);
}

function getMedian(values: number[]): number {
  if (values.length === 0) return 68;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function buildSearchCorpus(item: CompetitorItem): string {
  const parts: string[] = [
    item.title,
    item.category,
    item.description,
    item.salesSignal || '',
    ...item.serviceTiers.map((t) => `${t.name} ${t.scope}`),
  ];
  if (item.copyBreakdown) {
    parts.push(
      ...item.copyBreakdown.painHooks,
      ...item.copyBreakdown.deliveryGuarantees,
      ...item.copyBreakdown.antiDisputeClauses,
      ...item.copyBreakdown.conversionTriggers,
      item.copyBreakdown.differentiationGap
    );
  }
  return parts.join(' ').toLowerCase();
}

export function evaluateCompetitorDimensions(
  item: CompetitorItem,
  allItems: CompetitorItem[]
): CompetitorScoreProfile {
  const corpus = buildSearchCorpus(item);
  const allPrices = allItems.map((i) => i.currentPrice).filter((p) => p > 0);
  const medianPrice = getMedian(allPrices);
  const minMarketPrice = allPrices.length ? Math.min(...allPrices) : item.currentPrice;
  const maxMarketPrice = allPrices.length ? Math.max(...allPrices) : item.currentPrice;

  // 1. 响应速度 (Response Speed)
  const speedPoints = countKeywordMatches(corpus, [
    { pattern: /秒回|极速|立即|即时|马上|随时/, weight: 14 },
    { pattern: /15分钟|20分钟|30分钟|半小时/, weight: 15 },
    { pattern: /1小时|一小时|当天|当日|快速/, weight: 11 },
    { pattern: /加急|急单|不排队|优先/, weight: 10 },
    { pattern: /todesk|向日葵|远程|连线|语音/, weight: 9 },
    { pattern: /晚间|周末|全天|夜里|24小时/, weight: 8 },
  ]);
  const responseSpeed = clampScore(42 + speedPoints);
  const responseSignal =
    responseSpeed >= 80
      ? '含明确分钟级/加急远程承诺'
      : responseSpeed >= 62
        ? '具备远程连线与当日响应信号'
        : '文案较少强调响应时效';

  // 2. 排错复杂程度 (Troubleshooting Complexity)
  const complexityPoints = countKeywordMatches(corpus, [
    { pattern: /docker|compose|容器|镜像/, weight: 11 },
    { pattern: /pgvector|向量|mongodb|postgres|redis|数据库/, weight: 12 },
    { pattern: /gpu|cuda|显存|vram|ollama|量化|本地大模型/, weight: 12 },
    { pattern: /nginx|https|反代|域名|证书|端口|防火墙|网络|代理/, weight: 10 },
    { pattern: /企业|私有化|集群|生产|云服务器|linux|wsl/, weight: 11 },
    { pattern: /排错|报错|502|白屏|依赖|冲突|源码|oneapi|dify|fastgpt/, weight: 10 },
    { pattern: /cursor|claude|mcp|python|conda|node|环境/, weight: 8 },
  ]);
  const topTierPrice =
    item.serviceTiers.length > 0
      ? Math.max(...item.serviceTiers.map((t) => t.price))
      : item.currentPrice;
  const highTicketBonus = topTierPrice >= 140 ? 10 : topTierPrice >= 90 ? 6 : 0;
  const troubleshootingComplexity = clampScore(36 + complexityPoints + highTicketBonus);
  const complexitySignal =
    troubleshootingComplexity >= 82
      ? '覆盖生产级/多组件深层排错'
      : troubleshootingComplexity >= 65
        ? '涵盖主流容器与依赖排错'
        : '偏向基础安装或轻量排查';

  // 3. 价格竞争力 (Price Competitiveness — lower price relative to pool = higher score)
  let priceBase = 65;
  if (maxMarketPrice > minMarketPrice) {
    const normalizedCheapness =
      (maxMarketPrice - item.currentPrice) / (maxMarketPrice - minMarketPrice);
    priceBase = 38 + normalizedCheapness * 46;
  } else {
    priceBase = 68;
  }
  const lowestTierPrice =
    item.serviceTiers.length > 0
      ? Math.min(item.currentPrice, ...item.serviceTiers.map((t) => t.price))
      : item.currentPrice;
  const entryHookBonus = lowestTierPrice <= medianPrice * 0.72 ? 8 : lowestTierPrice <= medianPrice * 0.88 ? 4 : 0;
  const discountBonus =
    item.originalPrice && item.originalPrice > item.currentPrice
      ? Math.min(8, Math.round(((item.originalPrice - item.currentPrice) / item.originalPrice) * 25))
      : 0;
  const priceCompetitiveness = clampScore(priceBase + entryHookBonus + discountBonus);
  const diffFromMedianPct =
    medianPrice > 0 ? Math.round(((item.currentPrice - medianPrice) / medianPrice) * 100) : 0;
  const priceSignal =
    diffFromMedianPct <= -8
      ? `低于库内中位价 ${Math.abs(diffFromMedianPct)}%`
      : diffFromMedianPct >= 8
        ? `高于库内中位价 ${diffFromMedianPct}%`
        : '贴近市场中位价区间';

  // 4. 交付保障力 (Delivery Assurance)
  const assuranceKeywordPoints = countKeywordMatches(corpus, [
    { pattern: /不成功不收费|不解决不收费|无效退款|全额退|免费/, weight: 16 },
    { pattern: /跑通|验收|测试|演示|截图/, weight: 10 },
    { pattern: /售后|质保|3天|7天|免费维护|答疑/, weight: 12 },
    { pattern: /录屏|文档|笔记|教程|交接/, weight: 10 },
    { pattern: /一对一|手把手|边界|不含|前置|自备/, weight: 8 },
  ]);
  const breakdownBonus = item.copyBreakdown
    ? Math.min(16, (item.copyBreakdown.deliveryGuarantees.length + item.copyBreakdown.antiDisputeClauses.length) * 3)
    : 0;
  const deliveryAssurance = clampScore(38 + assuranceKeywordPoints + breakdownBonus);
  const assuranceSignal =
    deliveryAssurance >= 80
      ? '兜底承诺与防扯皮边界清晰'
      : deliveryAssurance >= 62
        ? '具备基础验收或售后保障'
        : '保障条款较薄弱，存在切入机会';

  // 5. 套餐阶梯深度 (SKU Tier Depth)
  const tierCount = item.serviceTiers.length;
  const tierPrices = item.serviceTiers.map((t) => t.price).filter((p) => p > 0);
  const tierSpread =
    tierPrices.length >= 2 ? Math.max(...tierPrices) - Math.min(...tierPrices) : 0;
  const hasDetailedScope = item.serviceTiers.filter((t) => t.scope.trim().length >= 8).length;
  const conversionBonus = item.copyBreakdown
    ? Math.min(10, item.copyBreakdown.conversionTriggers.length * 4)
    : 0;
  const tierDepth = clampScore(
    32 +
      Math.min(34, tierCount * 12) +
      Math.min(14, Math.round(tierSpread / 10)) +
      Math.min(10, hasDetailedScope * 4) +
      conversionBonus
  );
  const tierSignal =
    tierCount >= 3
      ? `${tierCount} 档阶梯（价差 ¥${tierSpread}）`
      : tierCount === 2
        ? `双档位报价（价差 ¥${tierSpread}）`
        : '单一报价，缺少高客单升级梯队';

  const scores: Record<RadarDimensionKey, number> = {
    responseSpeed,
    troubleshootingComplexity,
    priceCompetitiveness,
    deliveryAssurance,
    tierDepth,
  };

  const compositeScore = Math.round(
    (responseSpeed +
      troubleshootingComplexity +
      priceCompetitiveness +
      deliveryAssurance +
      tierDepth) /
      5
  );

  return {
    itemId: item.id,
    scores,
    compositeScore,
    signals: {
      responseSpeed: responseSignal,
      troubleshootingComplexity: complexitySignal,
      priceCompetitiveness: priceSignal,
      deliveryAssurance: assuranceSignal,
      tierDepth: tierSignal,
    },
  };
}

export type MyPositioningPreset = 'entry' | 'balanced' | 'premium';

export interface MySimulatedProfile {
  preset: MyPositioningPreset;
  targetPrice: number;
  label: string;
  scores: Record<RadarDimensionKey, number>;
}

export function evaluateMyPricingStrategy(
  targetPrice: number,
  preset: MyPositioningPreset,
  allItems: CompetitorItem[]
): MySimulatedProfile {
  const allPrices = allItems.map((i) => i.currentPrice).filter((p) => p > 0);
  const minMarketPrice = allPrices.length ? Math.min(...allPrices) : 45;
  const maxMarketPrice = allPrices.length ? Math.max(...allPrices) : 120;

  let priceComp = 70;
  if (maxMarketPrice > minMarketPrice) {
    const ratio = (maxMarketPrice - targetPrice) / (maxMarketPrice - minMarketPrice);
    priceComp = 40 + ratio * 48;
  } else {
    priceComp = targetPrice <= minMarketPrice ? 85 : 60;
  }

  if (preset === 'entry') {
    return {
      preset,
      targetPrice,
      label: `我的方案 · 低价引流排错 (¥${targetPrice})`,
      scores: {
        responseSpeed: 88,
        troubleshootingComplexity: 68,
        priceCompetitiveness: clampScore(priceComp + 6),
        deliveryAssurance: 84,
        tierDepth: 78,
      },
    };
  }

  if (preset === 'premium') {
    return {
      preset,
      targetPrice,
      label: `我的方案 · 复杂环境加急兜底 (¥${targetPrice})`,
      scores: {
        responseSpeed: 92,
        troubleshootingComplexity: 92,
        priceCompetitiveness: clampScore(priceComp),
        deliveryAssurance: 94,
        tierDepth: 90,
      },
    };
  }

  return {
    preset,
    targetPrice,
    label: `我的方案 · 主力远程部署排错 (¥${targetPrice})`,
    scores: {
      responseSpeed: 86,
      troubleshootingComplexity: 84,
      priceCompetitiveness: clampScore(priceComp + 3),
      deliveryAssurance: 90,
      tierDepth: 86,
    },
  };
}

export function generatePricingStrategyInsights(
  selectedItems: CompetitorItem[],
  allItems: CompetitorItem[],
  profilesById: Map<string, CompetitorScoreProfile>,
  myTargetPrice: number
): PricingStrategyInsights {
  const pool = allItems.length > 0 ? allItems : selectedItems;
  const prices = pool.map((i) => i.currentPrice).filter((p) => p > 0);
  const marketMedianPrice = Math.round(getMedian(prices));
  const marketMinPrice = prices.length ? Math.min(...prices) : 48;
  const marketMaxPrice = prices.length ? Math.max(...prices) : 99;

  const targetList = selectedItems.length > 0 ? selectedItems : pool;
  const dimAvgs = RADAR_DIMENSIONS.map((dim) => {
    const vals = targetList.map((it) => profilesById.get(it.id)?.scores[dim.key] ?? 60);
    const avg = vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 60;
    return { dim, avg };
  });

  const sortedByAvg = [...dimAvgs].sort((a, b) => a.avg - b.avg);
  const weakest = sortedByAvg[0];
  const strongest = sortedByAvg[sortedByAvg.length - 1];

  const recommendedEntryPrice = Math.max(39, Math.min(58, Math.round(marketMinPrice * 0.92)));
  const recommendedCorePrice = Math.max(
    58,
    Math.min(88, Math.round(marketMedianPrice * 0.96))
  );
  const recommendedProPrice = Math.max(
    98,
    Math.min(168, Math.round(Math.max(marketMaxPrice, marketMedianPrice * 1.45)))
  );

  const deltaPct =
    marketMedianPrice > 0
      ? Math.round(((myTargetPrice - marketMedianPrice) / marketMedianPrice) * 100)
      : 0;

  let myPositionLabel = '贴近市场中位价';
  if (deltaPct <= -12) {
    myPositionLabel = `低价破冰区（低于中位价 ${Math.abs(deltaPct)}%）`;
  } else if (deltaPct < 0) {
    myPositionLabel = `高性价比卡位（低于中位价 ${Math.abs(deltaPct)}%）`;
  } else if (deltaPct <= 15) {
    myPositionLabel = `中高端品质溢价（高于中位价 ${deltaPct}%）`;
  } else {
    myPositionLabel = `高客单专家档（高于中位价 ${deltaPct}%）`;
  }

  const actionableAdvice: string[] = [];

  actionableAdvice.push(
    `当前对比组在「${weakest.dim.label}」均分最低（${weakest.avg} 分），建议在首图与开头承诺中重点强化该维度的差异化卖点。`
  );

  if (myTargetPrice < recommendedEntryPrice) {
    actionableAdvice.push(
      `当前模拟定价 ¥${myTargetPrice} 偏低，易吸引低质咨询；建议仅作「单次报错诊断」引流档（¥${recommendedEntryPrice}），主推标准部署档锚定 ¥${recommendedCorePrice}。`
    );
  } else if (myTargetPrice <= recommendedCorePrice + 8) {
    actionableAdvice.push(
      `当前模拟定价 ¥${myTargetPrice} 处于主力成交甜蜜区，搭配「跑通验收 + 7天排错兜底」可比同价竞品多出明显转化优势。`
    );
  } else {
    actionableAdvice.push(
      `当前模拟定价 ¥${myTargetPrice} 高于中位价（¥${marketMedianPrice}），需绑定高复杂度交付项（如 Docker+向量库联调 / 录屏文档交接 / 30分钟极速响应）支撑溢价。`
    );
  }

  actionableAdvice.push(
    `建议采用三档漏斗报价：引流排查 ¥${recommendedEntryPrice} → 标准部署 ¥${recommendedCorePrice} → 复杂排错/生产调优 ¥${recommendedProPrice}，兼顾搜索点击与客单利润。`
  );

  return {
    marketMedianPrice,
    marketMinPrice,
    marketMaxPrice,
    recommendedEntryPrice,
    recommendedCorePrice,
    recommendedProPrice,
    weakestCompetitorDimension: weakest.dim,
    weakestCompetitorAvg: weakest.avg,
    strongestCompetitorDimension: strongest.dim,
    strongestCompetitorAvg: strongest.avg,
    myPositionLabel,
    actionableAdvice,
  };
}
