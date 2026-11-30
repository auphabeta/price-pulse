import dns from 'dns/promises';
import net from 'net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
]);

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function isBlockedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (net.isIPv4(normalized)) {
    return isBlockedIpv4(normalized);
  }
  if (net.isIPv6(normalized)) {
    // Reject IPv4-mapped IPv6 addresses targeting private/loopback ranges
    const mappedPrefix = '::ffff:';
    if (normalized.startsWith(mappedPrefix)) {
      const v4Part = normalized.slice(mappedPrefix.length);
      if (net.isIPv4(v4Part)) return isBlockedIpv4(v4Part);
    }
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
    if (
      normalized.startsWith('fe8') ||
      normalized.startsWith('fe9') ||
      normalized.startsWith('fea') ||
      normalized.startsWith('feb')
    ) {
      return true; // link-local fe80::/10
    }
    return false;
  }
  return true;
}

export function normalizeAndValidateAiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('请填写第三方 AI 接口地址（Base URL）。');
  }
  if (trimmed.length > 512) {
    throw new Error('接口地址过长，请检查后重试。');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('第三方 AI 接口地址格式无效，请输入完整的 HTTPS 地址（例如 https://api.openai.com/v1）。');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('出于安全要求，第三方 AI 接口地址仅支持 HTTPS 协议。');
  }

  if (parsed.username || parsed.password) {
    throw new Error('接口地址不能包含嵌入的用户名或密码。');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('不允许指向本地或内网保留域名。');
  }

  const unwrappedHost = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;

  if (net.isIP(unwrappedHost) && isBlockedIp(unwrappedHost)) {
    throw new Error('不允许指向内网、回环或保留 IP 地址。');
  }

  // Strip trailing slashes and any accidental /chat/completions suffix for consistent normalization
  let normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (normalizedPath.endsWith('/chat/completions')) {
    normalizedPath = normalizedPath.slice(0, -'/chat/completions'.length);
  }

  return `${parsed.origin}${normalizedPath}`;
}

export async function assertSafeOutboundAiUrl(baseUrl: string): Promise<string> {
  const normalized = normalizeAndValidateAiBaseUrl(baseUrl);
  const parsed = new URL(normalized);
  const host = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('目标地址解析为受限网络地址，请求已被拒绝。');
    }
    return normalized;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`无法解析第三方接口域名「${host}」，请检查地址是否正确。`);
  }

  if (!addresses.length || addresses.some((entry) => isBlockedIp(entry.address))) {
    throw new Error('目标域名解析指向受限或内网地址，请求已被拒绝。');
  }

  return normalized;
}

export function normalizeAndValidateWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('请填写推送目标地址（Webhook URL 或 Bark 地址）。');
  }
  if (trimmed.length > 1024) {
    throw new Error('推送地址过长，请检查后重试。');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('推送地址格式无效，请输入完整的 HTTPS 地址。');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('出于安全要求，外部推送地址仅支持 HTTPS 协议。');
  }

  if (parsed.username || parsed.password) {
    throw new Error('推送地址不能包含嵌入的用户名或密码。');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('不允许向本地或内网保留域名发送通知。');
  }

  const unwrappedHost = hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;

  if (net.isIP(unwrappedHost) && isBlockedIp(unwrappedHost)) {
    throw new Error('不允许向内网、回环或保留 IP 发送通知。');
  }

  return parsed.toString();
}

export async function assertSafeOutboundWebhookUrl(rawUrl: string): Promise<string> {
  const normalized = normalizeAndValidateWebhookUrl(rawUrl);
  const parsed = new URL(normalized);
  const host = parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']')
    ? parsed.hostname.slice(1, -1)
    : parsed.hostname;

  if (net.isIP(host)) {
    if (isBlockedIp(host)) {
      throw new Error('目标地址解析为受限网络地址，推送已被拒绝。');
    }
    return normalized;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new Error(`无法解析推送域名「${host}」，请检查地址是否正确。`);
  }

  if (!addresses.length || addresses.some((entry) => isBlockedIp(entry.address))) {
    throw new Error('推送域名解析指向受限或内网地址，请求已被拒绝。');
  }

  return normalized;
}

