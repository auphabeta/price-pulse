import crypto from 'crypto';
import type { NotificationChannelType } from '../src/types.ts';
import {
  listActiveDecryptedNotificationChannels,
  recordNotificationChannelDelivery,
} from '../src/db/monitorRepository.ts';
import { assertSafeOutboundWebhookUrl } from './urlGuard.ts';

export interface OutboundNotificationPayload {
  event: 'price_drop' | 'monitor_hit' | 'hit_price_down' | 'hit_delisted' | 'test';
  title: string;
  summary: string;
  details: string[];
  linkUrl?: string;
}

export interface NotificationDeliveryResult {
  ok: boolean;
  httpStatus?: number;
  message: string;
}

function buildDingTalkSignedUrl(baseUrl: string, secret: string): string {
  if (!secret.trim()) return baseUrl;
  const timestamp = Date.now();
  const stringToSign = `${timestamp}\n${secret.trim()}`;
  const sign = encodeURIComponent(
    crypto.createHmac('sha256', secret.trim()).update(stringToSign).digest('base64')
  );
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}timestamp=${timestamp}&sign=${sign}`;
}

function buildFeishuSignature(secret: string): { timestamp: string; sign: string } | null {
  if (!secret.trim()) return null;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const stringToSign = `${timestamp}\n${secret.trim()}`;
  const sign = crypto.createHmac('sha256', stringToSign).update('').digest('base64');
  return { timestamp, sign };
}

function normalizeBarkEndpoint(rawTarget: string): { endpoint: string; deviceKey?: string } {
  const trimmed = rawTarget.trim();
  // Allow user to paste either full https://api.day.app/<device_key> or bare device key
  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      endpoint: 'https://api.day.app/push',
      deviceKey: trimmed.replace(/^\/+|\/+$/g, ''),
    };
  }
  const parsed = new URL(trimmed);
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 1 && segments[0] !== 'push') {
    return {
      endpoint: `${parsed.origin}/push`,
      deviceKey: segments[0],
    };
  }
  return { endpoint: trimmed };
}

export async function sendSingleChannelNotification(
  channel: {
    id: string;
    type: NotificationChannelType;
    name: string;
    targetUrl: string;
    secret: string;
  },
  payload: OutboundNotificationPayload
): Promise<NotificationDeliveryResult> {
  try {
    let requestUrl = channel.targetUrl.trim();
    let bodyObj: Record<string, unknown>;

    const markdownLines = [
      `### ${payload.title}`,
      payload.summary,
      ...payload.details.map((d) => `- ${d}`),
      ...(payload.linkUrl ? [`- [查看商品原链接](${payload.linkUrl})`] : []),
    ].join('\n');

    if (channel.type === 'wecom') {
      requestUrl = await assertSafeOutboundWebhookUrl(requestUrl);
      bodyObj = {
        msgtype: 'markdown',
        markdown: {
          content: markdownLines,
        },
      };
    } else if (channel.type === 'dingtalk') {
      const safeBase = await assertSafeOutboundWebhookUrl(requestUrl);
      requestUrl = buildDingTalkSignedUrl(safeBase, channel.secret);
      bodyObj = {
        msgtype: 'markdown',
        markdown: {
          title: payload.title,
          text: markdownLines,
        },
      };
    } else if (channel.type === 'feishu') {
      requestUrl = await assertSafeOutboundWebhookUrl(requestUrl);
      const sig = buildFeishuSignature(channel.secret);
      const plainText = [
        payload.title,
        payload.summary,
        ...payload.details.map((d) => `• ${d}`),
        ...(payload.linkUrl ? [`链接：${payload.linkUrl}`] : []),
      ].join('\n');
      bodyObj = {
        ...(sig || {}),
        msg_type: 'text',
        content: {
          text: plainText,
        },
      };
    } else if (channel.type === 'bark') {
      const { endpoint, deviceKey } = normalizeBarkEndpoint(requestUrl);
      requestUrl = await assertSafeOutboundWebhookUrl(endpoint);
      const bodyText = [payload.summary, ...payload.details].join('\n');
      bodyObj = {
        ...(deviceKey ? { device_key: deviceKey } : {}),
        title: payload.title,
        body: bodyText,
        group: '价脉雷达',
        ...(payload.linkUrl ? { url: payload.linkUrl } : {}),
      };
    } else {
      requestUrl = await assertSafeOutboundWebhookUrl(requestUrl);
      bodyObj = {
        source: 'price-pulse-radar',
        event: payload.event,
        title: payload.title,
        summary: payload.summary,
        details: payload.details,
        linkUrl: payload.linkUrl || '',
        timestamp: new Date().toISOString(),
      };
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'User-Agent': 'PricePulse-Radar/1.0',
    };
    if (channel.type === 'webhook' && channel.secret.trim()) {
      headers['X-Webhook-Secret'] = channel.secret.trim();
    }

    const res = await fetch(requestUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyObj),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    const respText = await res.text().catch(() => '');
    let ok = res.ok;
    let errorDetail = '';

    // Check WeCom / DingTalk / Feishu JSON errcode / code even on HTTP 200
    if (ok && respText.trim().startsWith('{')) {
      try {
        const parsed = JSON.parse(respText) as {
          errcode?: number;
          errmsg?: string;
          code?: number;
          msg?: string;
        };
        if (typeof parsed.errcode === 'number' && parsed.errcode !== 0) {
          ok = false;
          errorDetail = `${parsed.errmsg || '渠道返回错误'} (errcode=${parsed.errcode})`;
        } else if (
          channel.type === 'feishu' &&
          typeof parsed.code === 'number' &&
          parsed.code !== 0
        ) {
          ok = false;
          errorDetail = `${parsed.msg || '飞书返回错误'} (code=${parsed.code})`;
        } else if (
          channel.type === 'bark' &&
          typeof parsed.code === 'number' &&
          parsed.code !== 200
        ) {
          ok = false;
          errorDetail = `${parsed.msg || 'Bark 推送失败'} (code=${parsed.code})`;
        }
      } catch {
        // non-json response on 200 is fine for generic webhooks
      }
    } else if (!ok) {
      errorDetail = `HTTP ${res.status}${respText ? ` · ${respText.slice(0, 140)}` : ''}`;
    }

    await recordNotificationChannelDelivery(channel.id, ok, errorDetail);

    return {
      ok,
      httpStatus: res.status,
      message: ok ? `已成功推送至「${channel.name}」` : errorDetail || `推送失败（HTTP ${res.status}）`,
    };
  } catch (err) {
    const msg = (err as Error)?.message || '推送请求超时或网络异常';
    await recordNotificationChannelDelivery(channel.id, false, msg).catch(() => {});
    return {
      ok: false,
      message: msg,
    };
  }
}

export async function dispatchUserNotifications(
  userUid: string,
  eventType: 'price_drop' | 'monitor_hit' | 'hit_price_down' | 'hit_delisted',
  payload: OutboundNotificationPayload
): Promise<number> {
  const channelFilter: 'price_drop' | 'monitor_hit' =
    eventType === 'price_drop' || eventType === 'hit_price_down' ? 'price_drop' : 'monitor_hit';
  const channels = await listActiveDecryptedNotificationChannels(userUid, channelFilter);
  if (channels.length === 0) return 0;

  const results = await Promise.all(
    channels.map((ch) => sendSingleChannelNotification(ch, payload))
  );
  return results.filter((r) => r.ok).length;
}
