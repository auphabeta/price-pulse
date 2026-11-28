import type {
  AiProviderTestResult,
  CompetitorItem,
  CopyBreakdown,
  DecisionAction,
  MyServiceTier,
  ParsedListingResult,
  Platform,
  PriceDecisionAdvice,
} from '../src/types.ts';
import { GeminiUpstreamError } from './gemini.ts';
import { assertSafeOutboundAiUrl } from './urlGuard.ts';

export interface ActiveThirdPartyAiConfig {
  providerName: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

export class ThirdPartyVisionUnsupportedError extends GeminiUpstreamError {
  constructor(message: string) {
    super(message, 400);
    this.name = 'ThirdPartyVisionUnsupportedError';
  }
}

export function isKnownTextOnlyThirdPartyModel(cfg: ActiveThirdPartyAiConfig): boolean {
  const model = cfg.model.trim().toLowerCase();
  // Classic text-only DeepSeek models do not accept image_url; newer models (e.g. deepseek-flash) try direct vision first and auto-fallback on 400
  if (/^deepseek-(chat|reasoner|coder|v3|r1)/i.test(model) && !model.includes('vl')) {
    return true;
  }
  return false;
}

type ChatMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } }
    >;

interface ChatMessage {
  role: 'system' | 'user';
  content: ChatMessageContent;
}

function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return candidate.slice(firstBrace, lastBrace + 1);
  }
  return candidate;
}

async function callOpenAiCompatibleChat(
  cfg: ActiveThirdPartyAiConfig,
  messages: ChatMessage[],
  options: { expectJson: boolean; hasImage?: boolean; maxTokens?: number; timeoutMs?: number }
): Promise<{ text: string; latencyMs: number }> {
  const safeBaseUrl = await assertSafeOutboundAiUrl(cfg.baseUrl);
  const endpoint = `${safeBaseUrl}/chat/completions`;
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 120000;
  const lowerModel = cfg.model.trim().toLowerCase();
  const lowerUrl = safeBaseUrl.toLowerCase();

  // Reasoning / Kimi K2-K3 models often enforce default temperature or slow thinking unless disabled
  const isFixedTempModel = /kimi-k[23]|reasoner|^o[134](-|$)/i.test(lowerModel);
  const isMoonshotKimiThinking =
    lowerUrl.includes('moonshot.cn') && /kimi-k[23]/i.test(lowerModel);

  const sendRequest = async (opts: {
    useJsonResponseFormat: boolean;
    includeTemperature: boolean;
    disableThinking: boolean;
  }) => {
    const body: Record<string, unknown> = {
      model: cfg.model.trim(),
      messages,
    };
    if (opts.includeTemperature) {
      body.temperature = 0.2;
    }
    if (opts.disableThinking) {
      body.thinking = { type: 'disabled' };
    }
    if (options.maxTokens) {
      body.max_tokens = options.maxTokens;
    }
    if (opts.useJsonResponseFormat) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const rawText = await res.text();
    return { status: res.status, ok: res.ok, rawText };
  };

  let response: { status: number; ok: boolean; rawText: string };
  let useJsonResponseFormat = options.expectJson;
  let includeTemperature = !isFixedTempModel;
  let disableThinking = isMoonshotKimiThinking;
  try {
    response = await sendRequest({ useJsonResponseFormat, includeTemperature, disableThinking });
    // Retry if the provider rejects optional compatibility parameters with HTTP 400
    for (let retry = 0; retry < 3 && !response.ok && response.status === 400; retry += 1) {
      const lower = response.rawText.toLowerCase();
      let changed = false;
      if (disableThinking && /thinking|unknown field|unrecognized|extra_forbidden|invalid.*param/i.test(lower)) {
        disableThinking = false;
        changed = true;
      }
      if (includeTemperature && /temperature/.test(lower)) {
        includeTemperature = false;
        changed = true;
      }
      if (useJsonResponseFormat && /response_format|json_object/.test(lower)) {
        useJsonResponseFormat = false;
        changed = true;
      }
      if (!changed) break;
      response = await sendRequest({ useJsonResponseFormat, includeTemperature, disableThinking });
    }
  } catch (err) {
    const msg = (err as Error)?.message || '';
    const errName = (err as Error)?.name || '';
    if (/abort|timeout/i.test(msg) || /TimeoutError|AbortError/i.test(errName)) {
      throw new GeminiUpstreamError(
        `第三方 AI 接口响应超时（已等待 ${Math.round(timeoutMs / 1000)} 秒），若当前使用慢速推理/Pro 模型，建议切换至更快模型（如 kimi-k2-turbo-preview、deepseek-chat、gpt-4o-mini）后重试。`,
        504
      );
    }
    if (msg.includes('redirect')) {
      throw new GeminiUpstreamError('第三方 AI 接口返回了不允许的重定向，请直接填写最终的 HTTPS 接口地址。', 400);
    }
    throw new GeminiUpstreamError(`连接第三方 AI 接口失败：${msg || '网络不可达'}`, 502);
  }

  if (!response.ok) {
    const providerMessage = parseProviderErrorMessage(response.rawText);

    if (response.status === 401 || response.status === 403) {
      throw new GeminiUpstreamError(
        `第三方 AI 密钥鉴权失败（${response.status}）${providerMessage ? `：${providerMessage.slice(0, 220)}` : '，请检查 API Key 是否正确或已过期。'}`,
        response.status
      );
    }
    if (response.status === 429) {
      throw new GeminiUpstreamError(
        `第三方 AI 接口触发限流或余额不足（429）${providerMessage ? `：${providerMessage.slice(0, 220)}` : ''}`,
        429
      );
    }
    // Check image/vision rejection BEFORE model-not-found so automatic Vision-OCR handoff triggers properly
    if (
      options.hasImage &&
      /image|vision|multimodal|content.*array|unsupported|deserialize|expected text|unknown variant|did not match any variant|ChatCompletionRequestContent|invalid.*content/i.test(
        providerMessage
      )
    ) {
      throw new ThirdPartyVisionUnsupportedError(
        `当前配置的第三方模型「${cfg.model}」不支持图片/截图识别（${providerMessage.slice(0, 180)}），请切换为多模态视觉模型或改为粘贴纯文本解析。`
      );
    }
    const isModelNotFound =
      !/image|vision|multimodal|temperature|response_format|json_object|content/i.test(
        providerMessage
      ) &&
      (/\b(model_not_found|invalid_model|no such model)\b/i.test(providerMessage) ||
        /\bmodel\b[^.,;\n]{0,60}\b(does not exist|not exist|not found|unavailable)\b/i.test(
          providerMessage
        ) ||
        /模型不存在|无权访问.*模型/.test(providerMessage));

    if (isModelNotFound) {
      throw new GeminiUpstreamError(
        `第三方接口提示模型「${cfg.model}」不存在或无访问权限（${response.status}）${providerMessage ? `：${providerMessage.slice(0, 220)}` : ''}`,
        400
      );
    }
    throw new GeminiUpstreamError(
      `第三方 AI 返回错误（${response.status}）${providerMessage ? `：${providerMessage.slice(0, 220)}` : ''}`,
      response.status >= 400 && response.status < 600 ? response.status : 502
    );
  }

  let parsedPayload: {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  try {
    parsedPayload = JSON.parse(response.rawText);
  } catch {
    throw new GeminiUpstreamError('第三方 AI 返回了非标准 JSON 响应，请检查接口地址是否为 OpenAI 兼容的 /v1 地址。', 502);
  }

  const rawContent = parsedPayload?.choices?.[0]?.message?.content;
  let text = '';
  if (typeof rawContent === 'string') {
    text = rawContent;
  } else if (Array.isArray(rawContent)) {
    text = rawContent
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n');
  }

  if (!text.trim()) {
    throw new GeminiUpstreamError('第三方 AI 返回内容为空，请检查所选模型是否可用。', 502);
  }

  return { text: text.trim(), latencyMs: Date.now() - startedAt };
}

function parseProviderErrorMessage(rawText: string): string {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string; code?: string | number; type?: string };
      message?: string;
      detail?: string;
    };
    const msg = parsed?.error?.message || parsed?.message || parsed?.detail || '';
    const code = parsed?.error?.code ? `[${parsed.error.code}] ` : '';
    return `${code}${msg}`.trim();
  } catch {
    return rawText.replace(/\s+/g, ' ').trim().slice(0, 180);
  }
}

export async function testThirdPartyAiConnection(
  cfg: ActiveThirdPartyAiConfig
): Promise<AiProviderTestResult> {
  const safeBaseUrl = await assertSafeOutboundAiUrl(cfg.baseUrl);
  const modelsEndpoint = `${safeBaseUrl}/models`;
  const startedAt = Date.now();
  const timeoutMs = 12000;

  let modelsRes: Response;
  let modelsRawText = '';
  try {
    modelsRes = await fetch(modelsEndpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    modelsRawText = await modelsRes.text();
  } catch (err) {
    const msg = (err as Error)?.message || '';
    const causeMsg = String((err as { cause?: { message?: string; code?: string } })?.cause?.message || (err as { cause?: { code?: string } })?.cause?.code || '');
    const detail = causeMsg && !msg.includes(causeMsg) ? `${msg} (${causeMsg})` : msg;
    if (/abort|timeout/i.test(detail)) {
      throw new GeminiUpstreamError(
        `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未响应）：请检查第三方 API 地址是否可达或是否存在网络限制。`,
        504
      );
    }
    if (/redirect/i.test(detail)) {
      throw new GeminiUpstreamError(
        '接口返回了重定向响应（已出于安全原因拦截），请直接填写最终的 HTTPS 接口地址。',
        400
      );
    }
    throw new GeminiUpstreamError(
      `无法连接到第三方 API 地址：${detail || '网络不可达或 TLS 握手失败'}`,
      502
    );
  }

  const pingLatencyMs = Date.now() - startedAt;

  if (modelsRes.ok) {
    let availableModelsCount: number | undefined;
    let modelWarning: string | undefined;
    let replyPreview = 'GET /models 轻量探测响应正常';

    try {
      const parsed = JSON.parse(modelsRawText) as {
        data?: Array<{ id?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      };
      const list = Array.isArray(parsed?.data)
        ? parsed.data.map((m) => String(m?.id || '')).filter(Boolean)
        : Array.isArray(parsed?.models)
          ? parsed.models.map((m) => String(m?.id || m?.name || '')).filter(Boolean)
          : [];

      if (list.length > 0) {
        availableModelsCount = list.length;
        const requestedModel = cfg.model.trim();
        if (requestedModel) {
          const exactMatch = list.includes(requestedModel);
          const suffixMatch = !exactMatch
            ? list.find((id) => id.endsWith(`/${requestedModel}`))
            : undefined;
          if (exactMatch) {
            replyPreview = `已检测到可用模型共 ${list.length} 个，且包含「${requestedModel}」`;
          } else if (suffixMatch) {
            replyPreview = `已检测到可用模型共 ${list.length} 个`;
            modelWarning = `接口返回的完整模型 ID 为「${suffixMatch}」（带前缀），建议将模型名称改为完整的「${suffixMatch}」以免调用报错。`;
          } else {
            const sample = list.slice(0, 4).join('、');
            modelWarning = `接口连接正常，但模型列表中未找到「${requestedModel}」（常见可用模型示例：${sample}），请确认模型名称拼写。`;
            replyPreview = `已检测到 ${list.length} 个可用模型`;
          }
        } else {
          replyPreview = `已检测到 ${list.length} 个可用模型（如 ${list.slice(0, 3).join('、')}）`;
        }
      }
    } catch {
      // Some gateways return plain 200 OK on /models; still valid connectivity
    }

    return {
      ok: true,
      latencyMs: pingLatencyMs,
      model: cfg.model.trim() || '未指定模型',
      replyPreview,
      pingEndpoint: 'GET /models',
      httpStatus: modelsRes.status,
      availableModelsCount,
      modelWarning,
    };
  }

  const providerDetail = parseProviderErrorMessage(modelsRawText);

  // Auth / quota errors fail immediately with concrete reason
  if (modelsRes.status === 401 || modelsRes.status === 403) {
    throw new GeminiUpstreamError(
      `API Key 鉴权失败（HTTP ${modelsRes.status}）${providerDetail ? `：${providerDetail}` : '，请检查密钥是否正确、有效或有对应权限。'}`,
      modelsRes.status
    );
  }
  if (modelsRes.status === 429) {
    throw new GeminiUpstreamError(
      `接口触发频率限制或余额不足（HTTP 429）${providerDetail ? `：${providerDetail}` : ''}`,
      429
    );
  }

  // Some compatible gateways do not implement GET /models (404/405/501); fall back to minimal chat ping
  if (
    (modelsRes.status === 404 || modelsRes.status === 405 || modelsRes.status === 501) &&
    cfg.model.trim()
  ) {
    const { text, latencyMs } = await callOpenAiCompatibleChat(
      cfg,
      [{ role: 'user', content: 'ping' }],
      { expectJson: false, maxTokens: 4, timeoutMs: 12000 }
    );
    return {
      ok: true,
      latencyMs,
      model: cfg.model.trim(),
      replyPreview: text.slice(0, 60) || 'POST /chat/completions 响应正常',
      pingEndpoint: 'POST /chat/completions',
      httpStatus: 200,
    };
  }

  throw new GeminiUpstreamError(
    `第三方接口返回错误（HTTP ${modelsRes.status}）${providerDetail ? `：${providerDetail}` : '，请检查接口地址是否包含正确的路径（例如 /v1）。'}`,
    modelsRes.status >= 400 && modelsRes.status < 600 ? modelsRes.status : 502
  );
}

export async function parseListingWithThirdParty(
  cfg: ActiveThirdPartyAiConfig,
  input: {
    rawText?: string;
    sourceUrl?: string;
    imageBase64?: string;
    imageMimeType?: string;
  }
): Promise<ParsedListingResult> {
  const promptText = `你是一位专注小红书与闲鱼技术服务类商品（尤其是 AI 部署、FastGPT、Dify、Ollama、Docker、远程排错）的商业情报分析师。
请从用户提供的截图与/或粘贴文本中，精准提取结构化商品情报，并严格返回一个 JSON 对象（不要输出任何额外说明或 Markdown 标记），字段必须严格包含：
{
  "platform": "xiaohongshu" 或 "xianyu",
  "title": "商品标题",
  "sellerName": "卖家昵称（未知填 未标注卖家）",
  "category": "FastGPT" | "Dify" | "Ollama本地大模型" | "Docker排错" | "AI编程环境" | "综合远程排错",
  "currentPrice": 数字（人民币元）,
  "originalPrice": 数字或省略,
  "salesSignal": "销量/想要/收藏信号字符串或空字符串",
  "serviceTiers": [{ "name": "档位名", "price": 数字, "scope": "范围说明" }],
  "description": "尽量完整保留或还原的商品详细描述原文",
  "copyBreakdown": {
    "painHooks": ["精炼痛点钩子（1-3条）"],
    "deliveryGuarantees": ["交付与保障承诺（1-3条）"],
    "antiDisputeClauses": ["防扯皮/边界条款（1-2条）"],
    "conversionTriggers": ["促单转化点（1-2条）"],
    "differentiationGap": "1句简明差异化反超切入点"
  }
}

要求：输出精炼准确，直接返回合法 JSON，不要多余解释。
补充信息：
原始链接：${input.sourceUrl || '未提供'}
粘贴文本：
${input.rawText || '（用户仅上传了截图，请直接从图片 OCR 并解析全部细节）'}`;

  const hasImage = Boolean(input.imageBase64 && input.imageMimeType);
  const userContent: ChatMessageContent = hasImage
    ? [
        { type: 'text', text: promptText },
        {
          type: 'image_url',
          image_url: {
            url: `data:${input.imageMimeType};base64,${input.imageBase64}`,
          },
        },
      ]
    : promptText;

  const { text } = await callOpenAiCompatibleChat(
    cfg,
    [
      {
        role: 'system',
        content: '你是严谨的结构化 JSON 数据提取助手，只输出合法 JSON 对象。',
      },
      { role: 'user', content: userContent },
    ],
    { expectJson: true, hasImage }
  );

  let parsed: ParsedListingResult;
  try {
    parsed = JSON.parse(extractJsonObject(text)) as ParsedListingResult;
  } catch {
    throw new GeminiUpstreamError('第三方 AI 返回的 JSON 格式无法解析，请更换更稳定的模型后重试。', 502);
  }

  const validCategories = new Set([
    'FastGPT',
    'Dify',
    'Ollama本地大模型',
    'Docker排错',
    'AI编程环境',
    '综合远程排错',
  ]);

  const rawBreakdown = parsed.copyBreakdown || {
    painHooks: [],
    deliveryGuarantees: [],
    antiDisputeClauses: [],
    conversionTriggers: [],
    differentiationGap: '',
  };

  return {
    platform: parsed.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu',
    title: String(parsed.title || '未命名竞品').trim(),
    sellerName: String(parsed.sellerName || '未标注卖家').trim(),
    category: validCategories.has(parsed.category) ? parsed.category : '综合远程排错',
    currentPrice:
      Number.isFinite(Number(parsed.currentPrice)) && Number(parsed.currentPrice) > 0
        ? Number(parsed.currentPrice)
        : 50,
    originalPrice:
      Number.isFinite(Number(parsed.originalPrice)) && Number(parsed.originalPrice) > 0
        ? Number(parsed.originalPrice)
        : undefined,
    salesSignal: parsed.salesSignal ? String(parsed.salesSignal).trim() : undefined,
    serviceTiers: Array.isArray(parsed.serviceTiers)
      ? parsed.serviceTiers.map((t) => ({
          name: String(t?.name || '标准服务'),
          price: Number(t?.price) || Number(parsed.currentPrice) || 50,
          scope: String(t?.scope || ''),
        }))
      : [],
    description: String(parsed.description || '').trim(),
    copyBreakdown: {
      painHooks: Array.isArray(rawBreakdown.painHooks) ? rawBreakdown.painHooks.map(String) : [],
      deliveryGuarantees: Array.isArray(rawBreakdown.deliveryGuarantees)
        ? rawBreakdown.deliveryGuarantees.map(String)
        : [],
      antiDisputeClauses: Array.isArray(rawBreakdown.antiDisputeClauses)
        ? rawBreakdown.antiDisputeClauses.map(String)
        : [],
      conversionTriggers: Array.isArray(rawBreakdown.conversionTriggers)
        ? rawBreakdown.conversionTriggers.map(String)
        : [],
      differentiationGap: String(rawBreakdown.differentiationGap || ''),
    },
  };
}

export async function analyzeCompetitorCopyWithThirdParty(
  cfg: ActiveThirdPartyAiConfig,
  item: CompetitorItem
): Promise<CopyBreakdown> {
  const prompt = `你是一位资深小红书与闲鱼技术服务类目转化率专家。
我们的业务方向是：「赚最后一公里排错的钱」——提供 50–100 元/次的远程协助代部署与排错。

请深度拆解下面这条竞品商品文案，严格返回 JSON 对象：
{
  "painHooks": ["2-4条痛点钩子"],
  "deliveryGuarantees": ["2-4条交付保障话术"],
  "antiDisputeClauses": ["1-3条防扯皮边界条款"],
  "conversionTriggers": ["2-3条促单锚点"],
  "differentiationGap": "1段差异化反超切入建议"
}

商品信息：
- 平台：${item.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
- 标题：${item.title}
- 分类：${item.category}
- 当前价格：¥${item.currentPrice}
- 套餐结构：${JSON.stringify(item.serviceTiers)}
- 完整描述原文：
${item.description}`;

  const { text } = await callOpenAiCompatibleChat(
    cfg,
    [
      { role: 'system', content: '你是严谨的结构化 JSON 文案分析助手，只输出合法 JSON 对象。' },
      { role: 'user', content: prompt },
    ],
    { expectJson: true }
  );

  let parsed: Omit<CopyBreakdown, 'analyzedAt'>;
  try {
    parsed = JSON.parse(extractJsonObject(text)) as Omit<CopyBreakdown, 'analyzedAt'>;
  } catch {
    throw new GeminiUpstreamError('第三方 AI 返回的文案拆解 JSON 无效，请稍后重试。', 502);
  }

  return {
    painHooks: Array.isArray(parsed.painHooks) ? parsed.painHooks.map(String) : [],
    deliveryGuarantees: Array.isArray(parsed.deliveryGuarantees)
      ? parsed.deliveryGuarantees.map(String)
      : [],
    antiDisputeClauses: Array.isArray(parsed.antiDisputeClauses)
      ? parsed.antiDisputeClauses.map(String)
      : [],
    conversionTriggers: Array.isArray(parsed.conversionTriggers)
      ? parsed.conversionTriggers.map(String)
      : [],
    differentiationGap: String(parsed.differentiationGap || ''),
    analyzedAt: new Date().toISOString(),
  };
}

export async function generateMyListingCopyWithThirdParty(
  cfg: ActiveThirdPartyAiConfig,
  input: {
    platform: Platform;
    coreFocus: string;
    extraEdge: string;
    tiers: MyServiceTier[];
    competitors: CompetitorItem[];
  }
): Promise<{
  titleOptions: string[];
  description: string;
  preOrderNotice: string;
  autoReplyScript: string;
  tags: string[];
}> {
  const competitorContext = input.competitors
    .map(
      (c, idx) =>
        `[参考竞品 ${idx + 1}] (${c.platform === 'xiaohongshu' ? '小红书' : '闲鱼'} | ¥${c.currentPrice}) 标题：${c.title}\n描述摘要：${c.description.slice(0, 320)}\n可差异化空位：${c.copyBreakdown?.differentiationGap || '暂无'}`
    )
    .join('\n\n');

  const tiersText = input.tiers
    .map((t) => `- ${t.name}：¥${t.price}（${t.duration}）｜范围：${t.scope}｜保障：${t.guarantee}`)
    .join('\n');

  const prompt = `你是一位擅长打造高转化技术服务商品页的运营顾问。
目标发布平台：${input.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
用户核心主攻方向：${input.coreFocus}
用户自填差异化优势：${input.extraEdge || '响应快、全程屏幕可见、附赠排错备忘录、不成功不收费'}
用户的阶梯报价方案：
${tiersText}

参考竞品情报：
${competitorContext || '暂无指定竞品，请基于 50-100 元主流技术排错市场特征撰写。'}

请严格返回以下结构的 JSON 对象：
{
  "titleOptions": ["高点击标题1", "高点击标题2", "高点击标题3"],
  "description": "完整商品正文描述",
  "preOrderNotice": "拍前须知与防扯皮边界声明",
  "autoReplyScript": "50-90字私信首句接待话术",
  "tags": ["标签1", "标签2", "标签3", "标签4", "标签5"]
}`;

  const { text } = await callOpenAiCompatibleChat(
    cfg,
    [
      { role: 'system', content: '你是严谨的结构化 JSON 电商文案生成助手，只输出合法 JSON 对象。' },
      { role: 'user', content: prompt },
    ],
    { expectJson: true }
  );

  let parsed: {
    titleOptions?: string[];
    description?: string;
    preOrderNotice?: string;
    autoReplyScript?: string;
    tags?: string[];
  };
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch {
    throw new GeminiUpstreamError('第三方 AI 返回的文案生成 JSON 无效，请稍后重试。', 502);
  }

  return {
    titleOptions: Array.isArray(parsed.titleOptions) ? parsed.titleOptions.map(String) : [],
    description: String(parsed.description || ''),
    preOrderNotice: String(parsed.preOrderNotice || ''),
    autoReplyScript: String(parsed.autoReplyScript || ''),
    tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
  };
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

export async function generatePriceDecisionAdviceWithThirdParty(
  cfg: ActiveThirdPartyAiConfig,
  targetItem: CompetitorItem,
  allItems: CompetitorItem[]
): Promise<PriceDecisionAdvice> {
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

  const prompt = `你是一位严谨的电商价格波动与定价策略分析师。请严格基于以下真实历史价格与市场波动率数据，返回 JSON 对象：
{
  "action": "立即入手" | "观望" | "等待反弹",
  "timingSignal": "8-16字简短时机标签",
  "summary": "1-2句核心判断（引用实际价格与波动率对比）",
  "rationale": ["依据1", "依据2", "依据3"],
  "suggestedNextMove": "1条可立即执行的动作建议"
}

商品数据：
- 商品标题：${targetItem.title}
- 所属平台：${targetItem.platform === 'xiaohongshu' ? '小红书' : '闲鱼'}
- 细分赛道：${targetItem.category}
- 当前最新报价：¥${targetItem.currentPrice}
- 降价目标预警价：¥${targetItem.alertConfig.targetPrice}（单次跌幅阈值：${targetItem.alertConfig.dropPercentThreshold}%）
- 历史最低价：¥${itemHistoricalLow}，历史最高价：¥${itemHistoricalHigh}
- 累计涨跌幅：${recentChangePct > 0 ? '+' : ''}${recentChangePct}%
- 该商品单次平均价格波动率：${itemVolatilityPct}%
- 全市场平均波动率：${marketAvgVolatilityPct}%（共 ${allItems.length} 款，市场中位价 ¥${marketMedianPrice}）

完整历史报价记录：
${historyLines}`;

  const { text } = await callOpenAiCompatibleChat(
    cfg,
    [
      { role: 'system', content: '你是严谨的结构化 JSON 定价分析助手，只输出合法 JSON 对象。' },
      { role: 'user', content: prompt },
    ],
    { expectJson: true }
  );

  let parsed: {
    action?: string;
    timingSignal?: string;
    summary?: string;
    rationale?: string[];
    suggestedNextMove?: string;
  };
  try {
    parsed = JSON.parse(extractJsonObject(text));
  } catch {
    throw new GeminiUpstreamError('第三方 AI 返回的决策建议 JSON 无效，请稍后重试。', 502);
  }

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
    rationale: Array.isArray(parsed.rationale) ? parsed.rationale.map(String) : [],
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
