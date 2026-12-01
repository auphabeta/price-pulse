import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  MonitorIngestItemInput,
  MonitorTask,
  MonitorTaskDraft,
  ServiceCategory,
} from '../src/types.ts';
import type { ActiveThirdPartyAiConfig } from './thirdPartyAi.ts';
import { GeminiUpstreamError } from './gemini.ts';
import { assertSafeOutboundAiUrl } from './urlGuard.ts';

const VALID_CATEGORIES: ServiceCategory[] = [
  'FastGPT',
  'Dify',
  'Ollama本地大模型',
  'Docker排错',
  'AI编程环境',
  '综合远程排错',
];

function sanitizeCategory(raw: unknown): ServiceCategory {
  const str = String(raw || '').trim();
  const matched = VALID_CATEGORIES.find((c) => c === str || str.includes(c));
  return matched || '综合远程排错';
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return candidate.slice(start, end + 1);
  }
  return candidate;
}

async function callThirdPartyJson(
  cfg: ActiveThirdPartyAiConfig,
  systemPrompt: string,
  userPrompt: string
): Promise<string> {
  const safeBaseUrl = await assertSafeOutboundAiUrl(cfg.baseUrl);
  const endpoint = `${safeBaseUrl}/chat/completions`;
  const lowerModel = cfg.model.trim().toLowerCase();
  const lowerUrl = safeBaseUrl.toLowerCase();
  const isFixedTemp = /kimi-k[23]|reasoner|^o[134](-|$)/i.test(lowerModel);
  const isMoonshotKimi = lowerUrl.includes('moonshot.cn') && /kimi-k[23]/i.test(lowerModel);

  let includeTemp = !isFixedTemp;
  let useJsonFormat = true;
  let disableThinking = isMoonshotKimi;

  const send = async () => {
    const body: Record<string, unknown> = {
      model: cfg.model.trim(),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    };
    if (includeTemp) body.temperature = 0.2;
    if (useJsonFormat) body.response_format = { type: 'json_object' };
    if (disableThinking) body.thinking = { type: 'disabled' };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  };

  let resp = await send();
  for (let i = 0; i < 3 && !resp.ok && resp.status === 400; i += 1) {
    const lower = resp.text.toLowerCase();
    let changed = false;
    if (disableThinking && /thinking|unknown|extra_forbidden|invalid.*param/i.test(lower)) {
      disableThinking = false;
      changed = true;
    }
    if (includeTemp && /temperature/.test(lower)) {
      includeTemp = false;
      changed = true;
    }
    if (useJsonFormat && /response_format|json_object/.test(lower)) {
      useJsonFormat = false;
      changed = true;
    }
    if (!changed) break;
    resp = await send();
  }

  if (!resp.ok) {
    throw new GeminiUpstreamError(
      `第三方 AI 调用失败（HTTP ${resp.status}）：${resp.text.slice(0, 200)}`,
      resp.status >= 400 && resp.status < 600 ? resp.status : 502
    );
  }

  const parsed = JSON.parse(resp.text) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = parsed.choices?.[0]?.message?.content;
  if (!content) {
    throw new GeminiUpstreamError('第三方 AI 返回了空内容，请稍后重试。', 502);
  }
  return extractJsonObject(content);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiUpstreamError(
      '服务端未配置 GEMINI_API_KEY，且未启用第三方 AI 模型，请先在「AI 接入配置」中启用模型。',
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

export async function draftMonitorTaskFromNaturalLanguage(
  naturalPrompt: string,
  activeThirdParty: ActiveThirdPartyAiConfig | null
): Promise<MonitorTaskDraft> {
  const cleanPrompt = naturalPrompt.trim();
  if (cleanPrompt.length < 3) {
    throw new GeminiUpstreamError('请输入更具体的监控需求描述（例如商品关键词、预算区间、排除条件）。', 400);
  }

  const systemPrompt =
    '你是闲鱼竞品与好价监控任务规划专家。请把用户的自然语言盯盘需求转换成严格的 JSON 配置对象，包含字段：' +
    'name（简洁任务名，16字内）、keyword（闲鱼搜索核心关键词）、category（必须从 FastGPT / Dify / Ollama本地大模型 / Docker排错 / AI编程环境 / 综合远程排错 中选最接近的一项）、' +
    'minPrice（数字或null）、maxPrice（数字或null）、region（省市地区或空字符串）、freeShippingOnly（布尔值）、' +
    'excludeKeywords（字符串数组，列出要过滤的配件/教程/引流词）、aiCriteria（给AI过滤商品用的详细中文评审标准）、' +
    'autoImportScore（0 表示仅进收件箱，或 80-95 表示高分自动入库）、intervalMinutes（巡检间隔分钟数，推荐 15-60）。只输出 JSON，不要多余解释。';

  let jsonRaw: string;
  if (activeThirdParty) {
    jsonRaw = await callThirdPartyJson(
      activeThirdParty,
      systemPrompt,
      `用户需求：${cleanPrompt}`
    );
  } else {
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `用户需求：${cleanPrompt}`,
      config: {
        systemInstruction: systemPrompt,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            keyword: { type: Type.STRING },
            category: { type: Type.STRING },
            minPrice: { type: Type.NUMBER, nullable: true },
            maxPrice: { type: Type.NUMBER, nullable: true },
            region: { type: Type.STRING },
            freeShippingOnly: { type: Type.BOOLEAN },
            excludeKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            aiCriteria: { type: Type.STRING },
            autoImportScore: { type: Type.INTEGER },
            intervalMinutes: { type: Type.INTEGER },
          },
          required: ['name', 'keyword', 'category', 'excludeKeywords', 'aiCriteria'],
        },
      },
    });
    jsonRaw = extractJsonObject(response.text || '{}');
  }

  const parsed = JSON.parse(jsonRaw) as Record<string, unknown>;
  const minPriceNum = Number(parsed.minPrice);
  const maxPriceNum = Number(parsed.maxPrice);

  return {
    name: String(parsed.name || `${cleanPrompt.slice(0, 14)}监控`).trim(),
    keyword: String(parsed.keyword || cleanPrompt.slice(0, 20)).trim(),
    category: sanitizeCategory(parsed.category),
    minPrice: Number.isFinite(minPriceNum) && minPriceNum > 0 ? minPriceNum : undefined,
    maxPrice: Number.isFinite(maxPriceNum) && maxPriceNum > 0 ? maxPriceNum : undefined,
    region: String(parsed.region || '').trim() || undefined,
    freeShippingOnly: Boolean(parsed.freeShippingOnly),
    excludeKeywords: Array.isArray(parsed.excludeKeywords)
      ? parsed.excludeKeywords.map((s) => String(s).trim()).filter(Boolean).slice(0, 12)
      : [],
    aiCriteria: String(
      parsed.aiCriteria || '识别真实有效商品，排除纯配件、引流虚标低价、纯资料教程及明显异常帖。'
    ).trim(),
    autoImportScore:
      Number.isFinite(Number(parsed.autoImportScore)) && Number(parsed.autoImportScore) >= 60
        ? Math.min(100, Math.round(Number(parsed.autoImportScore)))
        : 0,
    intervalMinutes:
      Number.isFinite(Number(parsed.intervalMinutes)) && Number(parsed.intervalMinutes) >= 5
        ? Math.min(1440, Math.round(Number(parsed.intervalMinutes)))
        : 30,
  };
}

export async function evaluateMonitorListing(
  task: MonitorTask,
  listing: MonitorIngestItemInput,
  activeThirdParty: ActiveThirdPartyAiConfig | null,
  warnings: string[] = []
): Promise<{
  score: number;
  verdict: 'recommended' | 'filtered';
  reason: string;
  tip: string;
}> {
  const systemPrompt =
    '你是资深闲鱼商品风控与竞品运营评估师。根据用户的监控任务要求，判断一条闲鱼商品是「高价值推荐(recommended)」还是「噪声过滤(filtered)」。' +
    '重点识别：引流假低价（如标价1元/9.9元实为定金或咨询费）、配件充主机、纯卖网盘教程冒充部署服务、成色或范围明显不符。' +
    '注意：若输入中包含 unverifiedFields（未能自动校验的字段如地区未知或包邮未知），请在评审与 tip 中提醒用户人工核实。' +
    '只输出严格 JSON：{ "score": 0-100整数, "verdict": "recommended"或"filtered", "reason": "简明判断依据（40字内）", "tip": "给卖家/买家的实操定价或避坑提示（40字内）" }。';

  const userPrompt = JSON.stringify(
    {
      task: {
        name: task.name,
        keyword: task.keyword,
        priceRange: [task.minPrice ?? null, task.maxPrice ?? null],
        region: task.region || '',
        freeShippingOnly: task.freeShippingOnly,
        excludeKeywords: task.excludeKeywords,
        aiCriteria: task.aiCriteria,
      },
      unverifiedFields: warnings,
      listing: {
        title: listing.title,
        price: listing.price,
        originalPrice: listing.originalPrice ?? null,
        sellerName: listing.sellerName || '未知卖家',
        region: listing.region || '',
        freeShipping: listing.freeShipping ?? null,
        salesSignal: listing.salesSignal || '',
        description: (listing.description || '').slice(0, 600),
      },
    },
    null,
    2
  );

  let jsonRaw: string;
  if (activeThirdParty) {
    jsonRaw = await callThirdPartyJson(activeThirdParty, systemPrompt, userPrompt);
  } else {
    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            score: { type: Type.INTEGER },
            verdict: { type: Type.STRING },
            reason: { type: Type.STRING },
            tip: { type: Type.STRING },
          },
          required: ['score', 'verdict', 'reason', 'tip'],
        },
      },
    });
    jsonRaw = extractJsonObject(response.text || '{}');
  }

  const parsed = JSON.parse(jsonRaw) as {
    score?: number;
    verdict?: string;
    reason?: string;
    tip?: string;
  };
  const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score) || 0)));
  const verdict: 'recommended' | 'filtered' =
    parsed.verdict === 'recommended' || (parsed.verdict !== 'filtered' && score >= 65)
      ? 'recommended'
      : 'filtered';

  return {
    score,
    verdict,
    reason: String(parsed.reason || (verdict === 'recommended' ? '符合监控条件与价位预期' : '与任务要求不匹配')).trim(),
    tip: String(parsed.tip || '').trim(),
  };
}
