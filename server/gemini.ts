import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';
import type {
  CompetitorItem,
  CopyBreakdown,
  DecisionAction,
  MyServiceTier,
  ParsedListingResult,
  Platform,
  PriceDecisionAdvice,
} from '../src/types.ts';

export class GeminiUpstreamError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'GeminiUpstreamError';
    this.statusCode = statusCode;
  }
}

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiUpstreamError(
      '服务端未配置 GEMINI_API_KEY，请在 Settings > Secrets 中检查密钥配置。',
      500
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

function extractErrorMeta(err: unknown): { status: number; rawMessage: string } {
  const anyErr = err as { status?: number; code?: number; message?: string };
  let status = Number(anyErr?.status || anyErr?.code || 0);
  const rawMessage = String(anyErr?.message || err || '');

  if (!status && rawMessage.includes('{')) {
    try {
      const jsonStart = rawMessage.indexOf('{');
      const parsed = JSON.parse(rawMessage.slice(jsonStart)) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error?.code) {
        status = Number(parsed.error.code);
      }
    } catch {
      // ignore non-JSON message
    }
  }

  if (!status) {
    if (/503|UNAVAILABLE|high demand|overloaded/i.test(rawMessage)) status = 503;
    else if (/429|RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) status = 429;
    else if (/403|PERMISSION_DENIED/i.test(rawMessage)) status = 403;
    else if (/400|API_KEY_INVALID|INVALID_ARGUMENT/i.test(rawMessage)) status = 400;
    else if (/404|NOT_FOUND/i.test(rawMessage)) status = 404;
    else if (/500|502|504|DEADLINE_EXCEEDED/i.test(rawMessage)) status = 503;
  }

  return { status, rawMessage };
}

function isRetryableTransientError(status: number, rawMessage: string): boolean {
  if (status === 503 || status === 500 || status === 502 || status === 504 || status === 429) {
    return true;
  }
  return /UNAVAILABLE|high demand|overloaded|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
    rawMessage
  );
}

function toFriendlyGeminiError(err: unknown): GeminiUpstreamError {
  if (err instanceof GeminiUpstreamError) return err;
  const { status, rawMessage } = extractErrorMeta(err);

  if (status === 503 || /UNAVAILABLE|high demand|overloaded/i.test(rawMessage)) {
    return new GeminiUpstreamError(
      'Gemini 模型当前处于高并发高峰期（503 临时繁忙），系统已自动重试并尝试备用模型仍未接通，请等待 10–30 秒后重试。',
      503
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(rawMessage)) {
    return new GeminiUpstreamError(
      '当前 Gemini API 请求配额已达上限（429），请稍后再试，或在 Settings > Secrets 中配置更高配额的密钥。',
      429
    );
  }
  if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMessage)) {
    return new GeminiUpstreamError(
      'Gemini API 密钥鉴权失败，请在 Settings > Secrets 中检查 GEMINI_API_KEY 配置。',
      403
    );
  }
  return new GeminiUpstreamError(
    `AI 服务调用失败（${status || '未知错误'}），请稍后重试。`,
    status >= 400 && status < 600 ? status : 500
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  const attempts: Array<{ model: string; delayBeforeMs: number; useLowThinking: boolean }> = [
    { model: PRIMARY_MODEL, delayBeforeMs: 0, useLowThinking: true },
    { model: PRIMARY_MODEL, delayBeforeMs: 900, useLowThinking: true },
    { model: FALLBACK_MODEL, delayBeforeMs: 600, useLowThinking: false },
    { model: FALLBACK_MODEL, delayBeforeMs: 1400, useLowThinking: false },
  ];

  let lastErr: unknown;

  for (let i = 0; i < attempts.length; i += 1) {
    const attempt = attempts[i];
    if (attempt.delayBeforeMs > 0) {
      const jitter = Math.floor(Math.random() * 250);
      await sleep(attempt.delayBeforeMs + jitter);
    }

    try {
      const mergedConfig = attempt.useLowThinking
        ? {
            ...params.config,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          }
        : params.config;

      return await ai.models.generateContent({
        ...params,
        model: attempt.model,
        config: mergedConfig,
      });
    } catch (err) {
      lastErr = err;
      const { status, rawMessage } = extractErrorMeta(err);
      console.warn(
        `[Gemini attempt ${i + 1}/${attempts.length} failed] model=${attempt.model} status=${status || 'unknown'}: ${rawMessage.slice(0, 200)}`
      );

      // Non-transient errors (invalid key, permission denied, bad request) fail fast
      if (!isRetryableTransientError(status, rawMessage)) {
        break;
      }
    }
  }

  throw toFriendlyGeminiError(lastErr);
}

export async function extractTextFromImageWithGemini(input: {
  imageBase64: string;
  imageMimeType: string;
}): Promise<string> {
  const ai = getClient();
  const response = await generateContentWithRetry(ai, {
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: input.imageMimeType,
            data: input.imageBase64,
          },
        },
        {
          text: `请忠实提取这张小红书或闲鱼商品截图中的全部可见文字与关键界面信息，不要省略，不要编造。
请按以下结构简明输出纯文本：
- 平台特征：（判断是闲鱼还是小红书及依据）
- 卖家昵称与状态：
- 标价与运费/原价：
- 想要/浏览/收藏/销量数据：
- 商品标题与完整正文描述（逐条保留）：
- SKU / 套餐档位（如有）：`,
        },
      ],
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new GeminiUpstreamError('未能从截图中识别到有效文字，请上传更清晰的商品截图。', 422);
  }
  return text;
}

export async function parseListingWithGemini(input: {
  rawText?: string;
  sourceUrl?: string;
  imageBase64?: string;
  imageMimeType?: string;
}): Promise<ParsedListingResult> {
  const ai = getClient();

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (input.imageBase64 && input.imageMimeType) {
    parts.push({
      inlineData: {
        mimeType: input.imageMimeType,
        data: input.imageBase64,
      },
    });
  }

  const promptText = `你是一位专注小红书与闲鱼技术服务类商品（尤其是 AI 部署、FastGPT、Dify、Ollama、Docker、远程排错）的商业情报分析师。
请从用户提供的截图与/或粘贴文本中，精准提取结构化商品情报。
要求：
1. platform 必须为 "xiaohongshu" 或 "xianyu"（若未明说，根据内容特征或链接判断，默认 "xianyu"）。
2. category 必须从以下枚举中选最贴切的一项："FastGPT"、"Dify"、"Ollama本地大模型"、"Docker排错"、"AI编程环境"、"综合远程排错"。
3. currentPrice 必须是明确的数字（人民币元）。如果文本或图片里有多个套餐价，取主推价或最显眼的标价，并把所有套餐明细放进 serviceTiers。
4. description 尽量完整保留或还原商品的详细文字描述，不要过度删减，方便用户研究竞品写法。
5. copyBreakdown 请客观提炼：painHooks（开头痛点钩子）、deliveryGuarantees（交付方式与保障承诺）、antiDisputeClauses（防扯皮/划定边界话术）、conversionTriggers（促单转化技巧）、differentiationGap（针对「最后一公里远程部署排错」卖法，我们可以超越该竞品的差异化切入点）。

补充信息：
原始链接：${input.sourceUrl || '未提供'}
粘贴文本：
${input.rawText || '（用户仅上传了截图，请直接从图片 OCR 并解析全部细节）'}`;

  parts.push({ text: promptText });

  const response = await generateContentWithRetry(ai, {
    contents: { parts },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          platform: { type: Type.STRING, description: 'xiaohongshu 或 xianyu' },
          title: { type: Type.STRING },
          sellerName: { type: Type.STRING },
          category: { type: Type.STRING },
          currentPrice: { type: Type.NUMBER },
          originalPrice: { type: Type.NUMBER },
          salesSignal: { type: Type.STRING },
          serviceTiers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                price: { type: Type.NUMBER },
                scope: { type: Type.STRING },
              },
              required: ['name', 'price', 'scope'],
            },
          },
          description: { type: Type.STRING },
          copyBreakdown: {
            type: Type.OBJECT,
            properties: {
              painHooks: { type: Type.ARRAY, items: { type: Type.STRING } },
              deliveryGuarantees: { type: Type.ARRAY, items: { type: Type.STRING } },
              antiDisputeClauses: { type: Type.ARRAY, items: { type: Type.STRING } },
              conversionTriggers: { type: Type.ARRAY, items: { type: Type.STRING } },
              differentiationGap: { type: Type.STRING },
            },
            required: [
              'painHooks',
              'deliveryGuarantees',
              'antiDisputeClauses',
              'conversionTriggers',
              'differentiationGap',
            ],
          },
        },
        required: [
          'platform',
          'title',
          'sellerName',
          'category',
          'currentPrice',
          'serviceTiers',
          'description',
          'copyBreakdown',
        ],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('AI 未返回有效解析结果，请补充更多商品文字或更清晰的截图。');
  }

  const parsed = JSON.parse(text) as ParsedListingResult;
  const validCategories = new Set([
    'FastGPT',
    'Dify',
    'Ollama本地大模型',
    'Docker排错',
    'AI编程环境',
    '综合远程排错',
  ]);

  return {
    ...parsed,
    platform: parsed.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    category: validCategories.has(parsed.category)
      ? parsed.category
      : '综合远程排错',
    currentPrice: Number.isFinite(parsed.currentPrice) && parsed.currentPrice > 0 ? parsed.currentPrice : 50,
    serviceTiers: Array.isArray(parsed.serviceTiers) ? parsed.serviceTiers : [],
  };
}

export async function analyzeCompetitorCopy(item: CompetitorItem): Promise<CopyBreakdown> {
  const ai = getClient();

  const prompt = `你是一位资深小红书与闲鱼技术服务类目转化率专家。
我们的业务方向是：「赚最后一公里排错的钱」——普通人看懂 AI 教程但装不上（网络报错、Docker 容器起不来、Ollama 显存溢出、FastGPT 向量库连不上、AI 编程工具环境配置），提供 50–100 元/次的远程协助代部署与排错。

请深度拆解下面这条竞品商品文案：
- 平台：${item.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
- 标题：${item.title}
- 分类：${item.category}
- 当前价格：¥${item.currentPrice}
- 套餐结构：${JSON.stringify(item.serviceTiers)}
- 完整描述原文：
${item.description}

请输出结构化拆解：
1. painHooks：2-4条，提炼其最抓人的痛点钩子。
2. deliveryGuarantees：2-4条，提炼其建立信任的交付方式与保障话术。
3. antiDisputeClauses：1-3条，提炼其预防退款/白嫖/无限加需求的边界设计。
4. conversionTriggers：2-3条，提炼其价格锚点或促单细节。
5. differentiationGap：1段具体可落地的差异化切入建议，指出该竞品的薄弱环节以及我们如何主打「最后一公里排错」反超。`;

  const response = await generateContentWithRetry(ai, {
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          painHooks: { type: Type.ARRAY, items: { type: Type.STRING } },
          deliveryGuarantees: { type: Type.ARRAY, items: { type: Type.STRING } },
          antiDisputeClauses: { type: Type.ARRAY, items: { type: Type.STRING } },
          conversionTriggers: { type: Type.ARRAY, items: { type: Type.STRING } },
          differentiationGap: { type: Type.STRING },
        },
        required: [
          'painHooks',
          'deliveryGuarantees',
          'antiDisputeClauses',
          'conversionTriggers',
          'differentiationGap',
        ],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('AI 文案拆解返回为空，请稍后重试。');
  }

  const parsed = JSON.parse(text) as Omit<CopyBreakdown, 'analyzedAt'>;
  return {
    ...parsed,
    analyzedAt: new Date().toISOString(),
  };
}

export async function generateMyListingCopy(input: {
  platform: Platform;
  coreFocus: string;
  extraEdge: string;
  tiers: MyServiceTier[];
  competitors: CompetitorItem[];
}): Promise<{
  titleOptions: string[];
  description: string;
  preOrderNotice: string;
  autoReplyScript: string;
  tags: string[];
}> {
  const ai = getClient();

  const competitorContext = input.competitors
    .map(
      (c, idx) =>
        `[参考竞品 ${idx + 1}] (${c.platform === 'xiaohongshu' ? '小红书' : '闲鱼'} | ¥${c.currentPrice}) 标题：${c.title}\n描述摘要：${c.description.slice(0, 320)}\n可差异化空位：${c.copyBreakdown?.differentiationGap || '暂无'}`
    )
    .join('\n\n');

  const tiersText = input.tiers
    .map((t) => `- ${t.name}：¥${t.price}（${t.duration}）｜范围：${t.scope}｜保障：${t.guarantee}`)
    .join('\n');

  const platformTone =
    input.platform === 'xiaohongshu'
      ? '小红书笔记 + 商品卡语境：开头用极强痛点共鸣钩住刷到的人（如“照教程装了一晚上还是报错？”），分段清晰易扫读，克制真诚的工程师人设，不浮夸不营销感过重，并配 5-7 个高搜索意图的中文话题标签（不带#号）。'
      : '闲鱼高转化商品详情页语境：首行直接给核心痛点+解决承诺+透明价格，方便搜索关键词命中（FastGPT、Dify、Ollama、Docker、显存溢出、远程排错），重点突出「先看截图评估再拍」「不成功全额退款」「防扯皮边界清晰」。';

  const prompt = `你是一位擅长打造高转化技术服务商品页的运营顾问。
用户准备上架「远程环境部署 / 最后一公里排错」服务，核心商业逻辑是：
AI 可以写出完整部署命令，但普通人电脑上的网络报错、Docker 容器起不来、Ollama 模型显存溢出、FastGPT 向量库连不上，来回截图问 AI 两小时也搞不定——这赚的是「替人省下折腾两小时」的钱。

目标发布平台：${input.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
平台风格要求：${platformTone}

用户核心主攻方向：${input.coreFocus}
用户自填差异化优势：${input.extraEdge || '响应快、全程屏幕可见、附赠排错备忘录、不成功不收费'}

用户的阶梯报价方案：
${tiersText}

已追踪的竞品参考情报：
${competitorContext || '暂无指定竞品，请基于 50-100 元主流技术排错市场特征撰写。'}

请生成：
1. titleOptions：3 个不同切入角度的高点击率标题（小红书控制在 20 字左右，闲鱼控制在 30 字内塞满精准搜索词）。
2. description：可直接复制上架的完整商品正文描述（结构清晰，自然融合三档报价、核心排错清单与信任保障）。
3. preOrderNotice：拍前须知 / 防扯皮声明（明确需先发配置与报错截图，界定环境排错与业务开发的边界）。
4. autoReplyScript：私信自动回复 / 首句接待话术（50-90字，快速引导对方发报错截图并促成下单）。
5. tags：5-7 个精准流量关键词标签（纯文字，不含 #）。`;

  const response = await generateContentWithRetry(ai, {
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          titleOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
          description: { type: Type.STRING },
          preOrderNotice: { type: Type.STRING },
          autoReplyScript: { type: Type.STRING },
          tags: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['titleOptions', 'description', 'preOrderNotice', 'autoReplyScript', 'tags'],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('AI 未返回文案结果，请稍后重试。');
  }
  return JSON.parse(text);
}

function computeItemVolatilityPct(item: CompetitorItem): number {
  const prices = item.priceHistory.map((p) => p.price).filter((n) => n > 0);
  if (prices.length < 2) return 0;
  let sumAbsPct = 0;
  for (let i = 1; i < prices.length; i += 1) {
    const prev = prices[i - 1];
    const curr = prices[i];
    if (prev > 0) {
      sumAbsPct += Math.abs((curr - prev) / prev) * 100;
    }
  }
  return Number((sumAbsPct / (prices.length - 1)).toFixed(1));
}

export async function generatePriceDecisionAdvice(
  targetItem: CompetitorItem,
  allItems: CompetitorItem[]
): Promise<PriceDecisionAdvice> {
  const ai = getClient();

  const itemPrices = targetItem.priceHistory.map((p) => p.price);
  const itemHistoricalLow = itemPrices.length ? Math.min(...itemPrices) : targetItem.currentPrice;
  const itemHistoricalHigh = itemPrices.length ? Math.max(...itemPrices) : targetItem.currentPrice;
  const firstPrice = itemPrices[0] ?? targetItem.currentPrice;
  const recentChangePct =
    firstPrice > 0
      ? Number((((targetItem.currentPrice - firstPrice) / firstPrice) * 100).toFixed(1))
      : 0;

  const itemVolatilityPct = computeItemVolatilityPct(targetItem);

  const marketVolatilities = allItems.map(computeItemVolatilityPct).filter((v) => v > 0);
  const marketAvgVolatilityPct = marketVolatilities.length
    ? Number(
        (
          marketVolatilities.reduce((acc, v) => acc + v, 0) / marketVolatilities.length
        ).toFixed(1)
      )
    : itemVolatilityPct;

  const sortedMarketPrices = allItems.map((i) => i.currentPrice).sort((a, b) => a - b);
  const marketMedianPrice =
    sortedMarketPrices.length === 0
      ? targetItem.currentPrice
      : sortedMarketPrices[Math.floor(sortedMarketPrices.length / 2)];

  const historyLines = targetItem.priceHistory
    .map(
      (pt, idx) =>
        `${idx + 1}. ${pt.recordedAt.slice(0, 10)}：¥${pt.price}${pt.note ? `（${pt.note}）` : ''}`
    )
    .join('\n');

  const prompt = `你是一位严谨的电商价格波动与定价策略分析师，服务对象正在监控小红书与闲鱼上的「远程环境部署排错」竞品价格波动。

请严格基于以下真实历史价格与市场波动率数据，给出清晰的操作建议：
- 商品标题：${targetItem.title}
- 所属平台：${targetItem.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
- 细分赛道：${targetItem.category}
- 当前最新报价：¥${targetItem.currentPrice}
- 设定的降价目标预警价：¥${targetItem.alertConfig.targetPrice}（单次跌幅阈值：${targetItem.alertConfig.dropPercentThreshold}%）
- 该商品历史最低价：¥${itemHistoricalLow}，历史最高价：¥${itemHistoricalHigh}
- 累计涨跌幅：${recentChangePct > 0 ? '+' : ''}${recentChangePct}%
- 该商品单次平均价格波动率：${itemVolatilityPct}%
- 全市场监控竞品平均波动率：${marketAvgVolatilityPct}%（共 ${allItems.length} 款竞品，市场中位价 ¥${marketMedianPrice}）

完整历史报价记录：
${historyLines}

决策准则：
1. action 必须且只能从以下三个值中精确选择一个：
   - "立即入手"：当前价已触达或低于目标预警价、处于历史低位区间，且跌势企稳或明显低于市场中位价，适合立即下手（或立即参考跟进）。
   - "观望"：当前价仍在高位或跌幅尚未充分释放、波动率仍偏高可能继续下探，建议继续观察下一轮调价。
   - "等待反弹"：当前价出现短期异常深跌/引流低价档（或明显偏离历史均线），需警惕促销撤回或后续价格回弹，建议观察价格是否反弹回稳再定策略。
2. timingSignal：一句简短的时机判断标签（8–16字，如「触及历史底部且低于市场中位价」）。
3. summary：1–2句直截了当的核心判断，必须引用实际价格与波动率对比。
4. rationale：2–3条具体数据依据（每条 1 句话，引用历史高低点、目标价差、以及该品波动率 vs 市场平均波动率）。
5. suggestedNextMove：1条可立即执行的动作建议（包含具体的价格参考或目标预警价微调建议）。`;

  const response = await generateContentWithRetry(ai, {
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: '必须是 立即入手、观望 或 等待反弹 之一',
          },
          timingSignal: { type: Type.STRING },
          summary: { type: Type.STRING },
          rationale: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          suggestedNextMove: { type: Type.STRING },
        },
        required: ['action', 'timingSignal', 'summary', 'rationale', 'suggestedNextMove'],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('AI 未返回辅助决策建议，请稍后重试。');
  }

  const parsed = JSON.parse(text) as {
    action: string;
    timingSignal: string;
    summary: string;
    rationale: string[];
    suggestedNextMove: string;
  };

  const validActions: DecisionAction[] = ['立即入手', '观望', '等待反弹'];
  const normalizedAction: DecisionAction = validActions.includes(parsed.action as DecisionAction)
    ? (parsed.action as DecisionAction)
    : '观望';

  return {
    itemId: targetItem.id,
    itemTitle: targetItem.title,
    action: normalizedAction,
    timingSignal: parsed.timingSignal || '基于历史波动综合评估',
    summary: parsed.summary || '',
    rationale: Array.isArray(parsed.rationale) ? parsed.rationale : [],
    suggestedNextMove: parsed.suggestedNextMove || '',
    metrics: {
      currentPrice: targetItem.currentPrice,
      targetPrice: targetItem.alertConfig.targetPrice,
      itemHistoricalLow,
      itemHistoricalHigh,
      itemVolatilityPct,
      marketAvgVolatilityPct,
      marketMedianPrice,
      recentChangePct,
    },
    generatedAt: new Date().toISOString(),
  };
}

