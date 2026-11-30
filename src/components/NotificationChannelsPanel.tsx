import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type { NotificationChannelPublic, NotificationChannelType } from '../types';
import { api, formatDateTime } from '../lib/api';

interface NotificationChannelsPanelProps {
  onNotify: (message: string) => void;
}

const CHANNEL_META: Record<
  NotificationChannelType,
  {
    label: string;
    placeholderUrl: string;
    secretLabel?: string;
    secretPlaceholder?: string;
    hint: string;
  }
> = {
  wecom: {
    label: '企业微信',
    placeholderUrl: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx',
    hint: '在企业微信群聊 -> 添加群机器人 -> 复制 Webhook 地址填入上方。',
  },
  dingtalk: {
    label: '钉钉机器人',
    placeholderUrl: 'https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx',
    secretLabel: '加签密钥（选填）',
    secretPlaceholder: 'SECxxxxxxxxxxxxxxxx',
    hint: '若群机器人开启了「加签」安全设置，请填入 SEC 开头的密钥；否则可留空（或使用自定义关键词「价脉雷达」）。',
  },
  feishu: {
    label: '飞书机器人',
    placeholderUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx',
    secretLabel: '签名校验密钥（选填）',
    secretPlaceholder: '飞书自定义机器人签名密钥',
    hint: '在飞书群设置 -> 群机器人 -> 添加自定义机器人并复制 Webhook 地址。',
  },
  bark: {
    label: 'Bark (iOS)',
    placeholderUrl: 'https://api.day.app/你的DeviceKey/',
    hint: '填写 Bark App 提供的 HTTPS 推送地址（含 DeviceKey，支持自建 Bark 域名）。',
  },
  webhook: {
    label: '通用 Webhook',
    placeholderUrl: 'https://your-server.example.com/hooks/pricepulse',
    secretLabel: 'X-Webhook-Secret（选填）',
    secretPlaceholder: '用于接收端验签的自定义密钥',
    hint: '以标准 JSON POST 发送事件，包含 event、title、body、price、score 与 sourceUrl 字段。',
  },
};

const CHANNEL_TYPES: NotificationChannelType[] = ['wecom', 'dingtalk', 'feishu', 'bark', 'webhook'];

export default function NotificationChannelsPanel({ onNotify }: NotificationChannelsPanelProps) {
  const [channels, setChannels] = useState<NotificationChannelPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [channelType, setChannelType] = useState<NotificationChannelType>('wecom');
  const [name, setName] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [notifyOnPriceDrop, setNotifyOnPriceDrop] = useState(true);
  const [notifyOnMonitorHit, setNotifyOnMonitorHit] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadChannels = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getNotificationChannels();
      setChannels(res.channels);
    } catch (err) {
      setError((err as Error).message || '加载外部推送通道失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadChannels();
  }, []);

  const currentMeta = CHANNEL_META[channelType];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUrl.trim()) {
      setFormError('请输入有效的 HTTPS 推送地址');
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const res = await api.createNotificationChannel({
        type: channelType,
        name: name.trim() || `${currentMeta.label}推送`,
        targetUrl: targetUrl.trim(),
        secret: secret.trim() || undefined,
        enabled: true,
        notifyOnPriceDrop,
        notifyOnMonitorHit,
      });
      setChannels((prev) => [res.channel, ...prev]);
      setName('');
      setTargetUrl('');
      setSecret('');
      setShowAddForm(false);
      onNotify(`已加密保存推送通道「${res.channel.name}」`);
    } catch (err) {
      setFormError((err as Error).message || '保存推送通道失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTogglePatch = async (
    channel: NotificationChannelPublic,
    patch: Partial<{ enabled: boolean; notifyOnPriceDrop: boolean; notifyOnMonitorHit: boolean }>
  ) => {
    setUpdatingId(channel.id);
    try {
      const res = await api.updateNotificationChannel(channel.id, patch);
      setChannels((prev) => prev.map((c) => (c.id === channel.id ? res.channel : c)));
    } catch (err) {
      onNotify((err as Error).message || '更新通道配置失败');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleTest = async (channel: NotificationChannelPublic) => {
    setTestingId(channel.id);
    try {
      const res = await api.testNotificationChannel(channel.id);
      setChannels(res.channels);
      onNotify(
        res.delivery.ok
          ? `通道「${channel.name}」测试推送成功（HTTP ${res.delivery.httpStatus ?? 200}）`
          : `通道「${channel.name}」推送失败：${res.delivery.message}`
      );
    } catch (err) {
      onNotify((err as Error).message || '发送测试推送失败');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (channel: NotificationChannelPublic) => {
    setDeletingId(channel.id);
    try {
      await api.deleteNotificationChannel(channel.id);
      setChannels((prev) => prev.filter((c) => c.id !== channel.id));
      onNotify(`已删除推送通道「${channel.name}」`);
    } catch (err) {
      onNotify((err as Error).message || '删除通道失败');
    } finally {
      setDeletingId(null);
    }
  };

  const enabledCount = channels.filter((c) => c.enabled).length;

  return (
    <section className="rounded-md border border-[#E2E8F0] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            <Webhook className="h-4 w-4 text-[#0F172A]" />
            <span>外部消息推送通道</span>
            <span className="font-mono text-xs font-normal tabular-nums text-[#64748B]">
              · 已启用 {enabledCount} / {channels.length} 个
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#64748B]">
            对接企业微信、钉钉、飞书、Bark 或通用 Webhook；当竞品跌破目标价或自动盯盘命中高分商机时自动外发提醒（URL 与密钥采用 AES-256-GCM 加密存储）
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((v) => !v);
            setFormError(null);
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E293B] whitespace-nowrap"
        >
          {showAddForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          {showAddForm ? '收起表单' : '新增推送通道'}
        </button>
      </div>

      {/* Add New Channel Form */}
      {showAddForm && (
        <form
          onSubmit={handleCreate}
          className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-[#334155]">选择通道类型</label>
            <div className="mt-2 flex flex-wrap gap-2">
              {CHANNEL_TYPES.map((t) => {
                const active = channelType === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setChannelType(t);
                      setFormError(null);
                    }}
                    className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#0F172A] bg-[#0F172A] text-white'
                        : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    {CHANNEL_META[t].label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="md:col-span-4">
              <label className="block text-xs font-medium text-[#334155]">通道名称</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`例如：我的${currentMeta.label}提醒群`}
                className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div className={currentMeta.secretLabel ? 'md:col-span-5' : 'md:col-span-8'}>
              <label className="block text-xs font-medium text-[#334155]">
                Webhook / 推送地址（仅支持 HTTPS）
              </label>
              <input
                type="url"
                required
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder={currentMeta.placeholderUrl}
                className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            {currentMeta.secretLabel && (
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-[#334155]">
                  {currentMeta.secretLabel}
                </label>
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder={currentMeta.secretPlaceholder}
                  className="mt-1.5 w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                />
              </div>
            )}
          </div>

          <p className="text-[11px] text-[#64748B]">{currentMeta.hint}</p>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-5 text-xs text-[#334155]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={notifyOnPriceDrop}
                  onChange={(e) => setNotifyOnPriceDrop(e.target.checked)}
                  className="h-4 w-4 accent-[#0F172A]"
                />
                降价预警触发时推送
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={notifyOnMonitorHit}
                  onChange={(e) => setNotifyOnMonitorHit(e.target.checked)}
                  className="h-4 w-4 accent-[#0F172A]"
                />
                自动盯盘 AI 推荐时推送
              </label>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] whitespace-nowrap"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                加密并保存通道
              </button>
            </div>
          </div>

          {formError && (
            <div className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}
        </form>
      )}

      {/* Channel List */}
      {loading ? (
        <div className="flex items-center justify-center py-8 text-xs text-[#64748B]">
          <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
          正在加载推送通道...
        </div>
      ) : error ? (
        <div className="px-5 py-6 text-xs text-[#B91C1C]">{error}</div>
      ) : channels.length === 0 ? (
        <div className="px-5 py-8 text-center text-xs text-[#64748B]">
          尚未配置外部推送通道。点击右上角「新增推送通道」即可接入企业微信、钉钉、飞书、Bark 或自定义 Webhook。
        </div>
      ) : (
        <div className="divide-y divide-[#E2E8F0]">
          {channels.map((ch) => {
            const meta = CHANNEL_META[ch.type] || CHANNEL_META.webhook;
            const busy = updatingId === ch.id || testingId === ch.id || deletingId === ch.id;
            return (
              <div
                key={ch.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[#0F172A]">{ch.name}</span>
                    <span className="text-[#CBD5E1]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#475569]">{meta.label}</span>
                    {ch.hasSecret && (
                      <>
                        <span className="text-[#CBD5E1]" aria-hidden="true">
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1 text-[#475569]">
                          <ShieldCheck className="h-3 w-3 text-[#16A34A]" />
                          已加签
                        </span>
                      </>
                    )}
                    <span className="text-[#CBD5E1]" aria-hidden="true">
                      ·
                    </span>
                    {ch.lastStatus === 'ok' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[#16A34A]">
                        <CheckCircle2 className="h-3 w-3" />
                        最近推送成功
                      </span>
                    ) : ch.lastStatus === 'error' ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[#DC2626]">
                        <AlertCircle className="h-3 w-3" />
                        推送异常
                      </span>
                    ) : (
                      <span className="text-[#64748B]">尚未测试</span>
                    )}
                    {ch.lastSentAt && (
                      <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                        ({formatDateTime(ch.lastSentAt)})
                      </span>
                    )}
                  </div>

                  <div className="mt-1 truncate font-mono text-[11px] text-[#64748B]">
                    {ch.targetMasked}
                  </div>
                  {ch.lastStatus === 'error' && ch.lastError && (
                    <div className="mt-1 text-[11px] text-[#B91C1C]">失败原因：{ch.lastError}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs shrink-0">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#334155] whitespace-nowrap">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={ch.notifyOnPriceDrop}
                      onChange={(e) =>
                        handleTogglePatch(ch, { notifyOnPriceDrop: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#0F172A]"
                    />
                    降价预警
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#334155] whitespace-nowrap">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={ch.notifyOnMonitorHit}
                      onChange={(e) =>
                        handleTogglePatch(ch, { notifyOnMonitorHit: e.target.checked })
                      }
                      className="h-3.5 w-3.5 accent-[#0F172A]"
                    />
                    盯盘命中
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-[#0F172A] whitespace-nowrap">
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={ch.enabled}
                      onChange={(e) => handleTogglePatch(ch, { enabled: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[#0F172A]"
                    />
                    {ch.enabled ? '已启用' : '已暂停'}
                  </label>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleTest(ch)}
                    className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
                  >
                    {testingId === ch.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Send className="h-3 w-3" />
                    )}
                    发送测试
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDelete(ch)}
                    className="p-1 text-[#94A3B8] hover:text-[#DC2626] disabled:opacity-40"
                    aria-label="删除推送通道"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
