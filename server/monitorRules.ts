import crypto from 'crypto';
import type {
  MonitorHit,
  MonitorHitEventType,
  MonitorIngestItemInput,
  MonitorTask,
  Platform,
} from '../src/types.ts';

export interface HardRuleCheckResult {
  passed: boolean;
  reason?: string;
  warnings: string[];
}

export interface HitChangeClassification {
  event: MonitorHitEventType | 'none';
  recordPrice: boolean;
  shouldReevaluateAi: boolean;
  shouldNotifyDrop: boolean;
  shouldNotifyDelisted: boolean;
  previousPrice?: number;
  priceDropAmount: number;
  priceDropPercent: number;
}

export function normalizeRegionText(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/(壮族|回族|维吾尔)?自治区|特别行政区/g, '')
    .replace(/(省|市|区)$/g, '')
    .replace(/(省|市)/g, '')
    .toLowerCase();
}

export function inferFreeShippingFromText(text: string): boolean | undefined {
  const s = String(text || '');
  if (!s.trim()) return undefined;
  // Check negative signals BEFORE positive ones so "不包邮" is never misclassified as free shipping
  if (/(不包邮|邮费自理|运费自理|运费到付|邮费到付|自付邮费|邮费另算)/.test(s)) {
    return false;
  }
  if (/(包邮|免运费|免邮|包邮费)/.test(s)) {
    return true;
  }
  return undefined;
}

export function parseNumericPrice(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw ?? '')
    .replace(/,/g, '')
    .replace(/[^\d.]/g, '');
  if (!cleaned) return NaN;
  return Number(cleaned);
}

export function normalizeListingStatus(raw: unknown): 'on_sale' | 'delisted' | 'sold' | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'sold' || s.includes('已卖出') || s.includes('已售') || s.includes('已拍下')) {
    return 'sold';
  }
  if (s === 'delisted' || s === 'offline' || s.includes('已下架') || s.includes('失效')) {
    return 'delisted';
  }
  if (s === 'on_sale' || s === 'active' || s.includes('在售')) {
    return 'on_sale';
  }
  return undefined;
}

export function buildExternalId(listing: MonitorIngestItemInput): string {
  if (listing.externalId && listing.externalId.trim()) {
    return listing.externalId.trim().slice(0, 120);
  }
  if (listing.sourceUrl && listing.sourceUrl.trim()) {
    const idMatch = listing.sourceUrl.match(/[?&]id=(\d+)/i);
    if (idMatch?.[1]) return `xy-${idMatch[1]}`;
    return crypto.createHash('sha1').update(listing.sourceUrl.trim()).digest('hex').slice(0, 20);
  }
  const basis = `${listing.title.trim()}|${(listing.sellerName || '').trim()}`;
  return crypto.createHash('sha1').update(basis).digest('hex').slice(0, 20);
}

export function normalizeIngestItem(raw: Record<string, unknown>): MonitorIngestItemInput | null {
  const title = String(raw.title ?? raw.name ?? '').trim();
  const price = parseNumericPrice(raw.price);
  if (!title || !Number.isFinite(price) || price <= 0) {
    return null;
  }

  const origParsed =
    raw.originalPrice !== undefined || raw.original_price !== undefined
      ? parseNumericPrice(raw.originalPrice ?? raw.original_price)
      : NaN;

  const platform: Platform = raw.platform === 'xiaohongshu' ? 'xiaohongshu' : 'xianyu';
  const sellerName = String(raw.sellerName ?? raw.seller ?? raw.seller_name ?? '').trim() || '闲鱼卖家';
  const region = String(raw.region ?? raw.area ?? raw.location ?? '').trim() || undefined;
  const salesSignal = String(raw.salesSignal ?? raw.sales_signal ?? raw.wants ?? '').trim() || undefined;
  const sourceUrl = String(raw.sourceUrl ?? raw.source_url ?? raw.url ?? raw.link ?? '').trim() || undefined;
  const description = String(raw.description ?? raw.desc ?? '').trim() || undefined;

  let freeShipping: boolean | undefined;
  const explicitFree = raw.freeShipping ?? raw.free_shipping ?? raw.postFree ?? raw.isFreeShipping;
  if (typeof explicitFree === 'boolean') {
    freeShipping = explicitFree;
  } else if (typeof explicitFree === 'string') {
    const lower = explicitFree.trim().toLowerCase();
    if (lower === 'true' || lower === '1' || lower === 'yes' || lower === '包邮') {
      freeShipping = true;
    } else if (lower === 'false' || lower === '0' || lower === 'no' || lower === '不包邮') {
      freeShipping = false;
    }
  } else if (typeof explicitFree === 'number') {
    freeShipping = explicitFree > 0;
  }

  if (freeShipping === undefined) {
    freeShipping = inferFreeShippingFromText(`${title} ${description || ''} ${salesSignal || ''}`);
  }

  const externalIdRaw = raw.externalId ?? raw.external_id ?? raw.id ?? raw.itemId ?? raw.item_id;
  const externalId = externalIdRaw ? String(externalIdRaw).trim() : undefined;
  const status = normalizeListingStatus(raw.status ?? raw.itemStatus ?? raw.state);

  return {
    externalId,
    platform,
    title: title.slice(0, 200),
    sellerName: sellerName.slice(0, 80),
    price,
    originalPrice: Number.isFinite(origParsed) && origParsed > 0 ? origParsed : undefined,
    region,
    salesSignal,
    sourceUrl,
    description: description ? description.slice(0, 2000) : undefined,
    freeShipping,
    status,
  };
}

export function normalizeIngestPayload(body: unknown): MonitorIngestItemInput[] {
  if (!body || typeof body !== 'object') return [];
  const obj = body as Record<string, unknown>;

  let rawList: unknown[] = [];
  if (Array.isArray(obj.items)) {
    rawList = obj.items;
  } else if (obj.item && typeof obj.item === 'object') {
    rawList = [obj.item];
  } else if (obj.title !== undefined && obj.price !== undefined) {
    rawList = [obj];
  }

  const normalized: MonitorIngestItemInput[] = [];
  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const item = normalizeIngestItem(entry as Record<string, unknown>);
    if (item) normalized.push(item);
  }
  return normalized;
}

export function checkHardRules(
  task: Pick<MonitorTask, 'minPrice' | 'maxPrice' | 'region' | 'freeShippingOnly' | 'excludeKeywords'>,
  listing: MonitorIngestItemInput
): HardRuleCheckResult {
  const warnings: string[] = [];

  if (task.minPrice !== undefined && listing.price < task.minPrice) {
    return {
      passed: false,
      reason: `标价 ¥${listing.price} 低于任务下限 ¥${task.minPrice}（疑似引流/定金价）`,
      warnings,
    };
  }
  if (task.maxPrice !== undefined && listing.price > task.maxPrice) {
    return {
      passed: false,
      reason: `标价 ¥${listing.price} 超出任务预算上限 ¥${task.maxPrice}`,
      warnings,
    };
  }

  const combinedText = `${listing.title} ${listing.description || ''}`.toLowerCase();
  for (const kw of task.excludeKeywords) {
    const clean = kw.trim().toLowerCase();
    if (clean && combinedText.includes(clean)) {
      return {
        passed: false,
        reason: `命中排除词「${kw}」已自动过滤`,
        warnings,
      };
    }
  }

  if (task.region && task.region.trim()) {
    const targetRegionNorm = normalizeRegionText(task.region);
    const itemRegionRaw = (listing.region || '').trim();
    if (!itemRegionRaw) {
      warnings.push(`地区未知，未校验目标区域「${task.region.trim()}」`);
    } else {
      const itemRegionNorm = normalizeRegionText(itemRegionRaw);
      if (targetRegionNorm && !itemRegionNorm.includes(targetRegionNorm)) {
        return {
          passed: false,
          reason: `商品地区「${itemRegionRaw}」不在目标区域「${task.region.trim()}」内`,
          warnings,
        };
      }
    }
  }

  if (task.freeShippingOnly) {
    if (listing.freeShipping === false) {
      return {
        passed: false,
        reason: '该商品未包邮，不符合任务「仅看包邮」条件',
        warnings,
      };
    }
    if (listing.freeShipping === undefined) {
      warnings.push('包邮状态未知，未校验「仅看包邮」条件');
    }
  }

  return { passed: true, warnings };
}

export function isWithinEventDedupWindow(
  lastEvent: MonitorHitEventType | string | undefined,
  lastEventAtIso: string | undefined,
  nextEvent: MonitorHitEventType,
  nowMs: number,
  windowMs = 30 * 60 * 1000
): boolean {
  if (!lastEvent || lastEvent !== nextEvent || !lastEventAtIso) return false;
  const lastMs = new Date(lastEventAtIso).getTime();
  if (Number.isNaN(lastMs)) return false;
  return nowMs - lastMs < windowMs;
}

export function classifyHitChange(
  existing: Pick<
    MonitorHit,
    'price' | 'aiVerdict' | 'status' | 'lastEvent' | 'lastEventAt' | 'criteriaVersion'
  > | null,
  incoming: Pick<MonitorIngestItemInput, 'price' | 'status'>,
  options?: {
    taskCriteriaVersion?: number;
    nowMs?: number;
    priceRecordEpsilon?: number;
    minNotifyDropAmount?: number;
    minNotifyDropPercent?: number;
  }
): HitChangeClassification {
  const taskCriteriaVersion = options?.taskCriteriaVersion ?? 1;
  const nowMs = options?.nowMs ?? Date.now();
  const epsilon = options?.priceRecordEpsilon ?? 0.01;
  const minDropAmt = options?.minNotifyDropAmount ?? 1;
  const minDropPct = options?.minNotifyDropPercent ?? 1;

  // Brand-new listing
  if (!existing) {
    const explicitDelisted = incoming.status === 'delisted' || incoming.status === 'sold';
    return {
      event: explicitDelisted ? 'delisted' : 'new',
      recordPrice: true,
      shouldReevaluateAi: !explicitDelisted,
      shouldNotifyDrop: false,
      shouldNotifyDelisted: false,
      priceDropAmount: 0,
      priceDropPercent: 0,
    };
  }

  const criteriaChanged = (existing.criteriaVersion ?? 1) !== taskCriteriaVersion;

  // Explicit delisted / sold signal
  if (incoming.status === 'delisted' || incoming.status === 'sold') {
    const deduped = isWithinEventDedupWindow(existing.lastEvent, existing.lastEventAt, 'delisted', nowMs);
    return {
      event: 'delisted',
      recordPrice: false,
      shouldReevaluateAi: false,
      shouldNotifyDrop: false,
      shouldNotifyDelisted:
        !deduped && existing.aiVerdict === 'recommended' && existing.status !== 'ignored',
      previousPrice: existing.price,
      priceDropAmount: 0,
      priceDropPercent: 0,
    };
  }

  // Previously delisted, now seen again -> relisted
  if (existing.lastEvent === 'delisted') {
    const priceChanged = Math.abs(incoming.price - existing.price) >= epsilon;
    return {
      event: 'relisted',
      recordPrice: priceChanged,
      shouldReevaluateAi: criteriaChanged || (existing.aiVerdict === 'filtered' && priceChanged),
      shouldNotifyDrop: false,
      shouldNotifyDelisted: false,
      previousPrice: priceChanged ? existing.price : undefined,
      priceDropAmount: 0,
      priceDropPercent: 0,
    };
  }

  const diff = incoming.price - existing.price;

  // Price dropped
  if (diff <= -epsilon) {
    const dropAmount = Number((existing.price - incoming.price).toFixed(2));
    const dropPercent =
      existing.price > 0 ? Number(((dropAmount / existing.price) * 100).toFixed(1)) : 0;
    const significantDrop = dropAmount >= minDropAmt && dropPercent >= minDropPct;
    const deduped = isWithinEventDedupWindow(
      existing.lastEvent,
      existing.lastEventAt,
      'price_down',
      nowMs
    );
    // Important fix: if previously filtered (e.g., over maxPrice), a price drop may now qualify!
    const shouldReevaluateAi = criteriaChanged || existing.aiVerdict === 'filtered';

    return {
      event: 'price_down',
      recordPrice: true,
      shouldReevaluateAi,
      shouldNotifyDrop:
        significantDrop &&
        !deduped &&
        existing.aiVerdict === 'recommended' &&
        existing.status !== 'ignored',
      shouldNotifyDelisted: false,
      previousPrice: existing.price,
      priceDropAmount: dropAmount,
      priceDropPercent: dropPercent,
    };
  }

  // Price increased
  if (diff >= epsilon) {
    return {
      event: 'price_up',
      recordPrice: true,
      shouldReevaluateAi: criteriaChanged,
      shouldNotifyDrop: false,
      shouldNotifyDelisted: false,
      previousPrice: existing.price,
      priceDropAmount: 0,
      priceDropPercent: 0,
    };
  }

  // Price unchanged
  return {
    event: 'none',
    recordPrice: false,
    shouldReevaluateAi: criteriaChanged,
    shouldNotifyDrop: false,
    shouldNotifyDelisted: false,
    priceDropAmount: 0,
    priceDropPercent: 0,
  };
}
