import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCheck,
  ExternalLink,
  Loader2,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CompetitorItem, DecisionAction, PriceAlertEvent, PriceDecisionAdvice } from '../types';
import {
  api,
  calcItemPriceStats,
  formatDateTime,
  getBrowserNotificationStatus,
  platformLabel,
  requestBrowserNotificationPermission,
  sendBrowserNotification,
} from '../lib/api';
import NotificationChannelsPanel from './NotificationChannelsPanel';

interface AlertsViewProps {
  items: CompetitorItem[];
  alerts: PriceAlertEvent[];
  activeAiLabel?: string;
  onItemUpdated: (item: CompetitorItem) => void;
  onAlertsUpdated: (alerts: PriceAlertEvent[]) => void;
  onOpenItem: (item: CompetitorItem) => void;
  onTriggerTestToast: (message: string) => void;
}

function actionStyle(action: DecisionAction): { textClass: string; label: string } {
  if (action === '立即入手') {
    return { textClass: 'text-[#16A34A]', label: '立即入手' };
  }
  if (action === '等待反弹') {
    return { textClass: 'text-[#2563EB]', label: '等待反弹' };
  }
  return { textClass: 'text-[#D97706]', label: '观望' };
}

export default function AlertsView({
  items,
  alerts,
  activeAiLabel,
  onItemUpdated,
  onAlertsUpdated,
  onOpenItem,
  onTriggerTestToast,
}: AlertsViewProps) {
  const [notifStatus, setNotifStatus] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationStatus()
  );
  const [savingId, setSavingId] = useState<string | null>(null);
  const [draftRules, setDraftRules] = useState<
    Record<string, { targetPrice: string; dropPercentThreshold: string; enabled: boolean }>
  >({});

  // Gemini Decision Advice State
  const [selectedAdviceItemId, setSelectedAdviceItemId] = useState<string>(
    () => alerts[0]?.itemId || items[0]?.id || ''
  );
  const [adviceByItem, setAdviceByItem] = useState<Record<string, PriceDecisionAdvice>>({});
  const [loadingAdviceId, setLoadingAdviceId] = useState<string | null>(null);
  const [adviceError, setAdviceError] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedAdviceItemId || !items.some((i) => i.id === selectedAdviceItemId)) {
      const fallback = alerts[0]?.itemId || items[0]?.id || '';
      if (fallback && items.some((i) => i.id === fallback)) {
        setSelectedAdviceItemId(fallback);
      } else {
        setSelectedAdviceItemId(items[0]?.id || '');
      }
    }
  }, [items, alerts, selectedAdviceItemId]);

  const unreadCount = alerts.filter((a) => !a.read).length;
  const activeAdvice = selectedAdviceItemId ? adviceByItem[selectedAdviceItemId] : undefined;

  const handleRequestAdvice = async (itemId: string) => {
    if (!itemId) return;
    setSelectedAdviceItemId(itemId);
    setAdviceError(null);
    setLoadingAdviceId(itemId);
    try {
      const { advice } = await api.getPriceDecisionAdvice(itemId);
      setAdviceByItem((prev) => ({
        ...prev,
        [itemId]: advice,
      }));
    } catch (err) {
      setAdviceError((err as Error).message || '获取辅助决策建议失败，请稍后重试');
    } finally {
      setLoadingAdviceId(null);
    }
  };

  const handleEnableBrowserNotif = async () => {
    const result = await requestBrowserNotificationPermission();
    setNotifStatus(result);
    if (result === 'granted') {
      sendBrowserNotification(
        '价脉雷达 · 降价提醒已启用',
        '当小红书或闲鱼竞品跌破目标提醒价时，将在此弹出实时通知。'
      );
      onTriggerTestToast('浏览器桌面通知已授权并开启');
    } else if (result === 'denied') {
      onTriggerTestToast('浏览器已拦截通知权限，请在浏览器地址栏站点设置中允许通知');
    }
  };

  const handleSendTestAlert = () => {
    const sampleTitle = items[0]?.title || 'FastGPT 本地部署+向量库排错';
    const sampleBody = `【测试提醒】${sampleTitle} 最新报价 ¥58，已跌破设定目标价 ¥65（降幅 14.7%）`;
    const sentNative = sendBrowserNotification('价脉雷达 · 降价预警测试', sampleBody);
    onTriggerTestToast(
      sentNative
        ? '已发送测试提醒（应用内提醒条 + 浏览器桌面弹窗）'
        : '已发送应用内测试提醒（开启浏览器通知权限后可同步弹出系统桌面弹窗）'
    );
  };

  const handleMarkRead = async (id: string) => {
    try {
      await api.markAlertRead(id);
      onAlertsUpdated(alerts.map((a) => (a.id === id ? { ...a, read: true } : a)));
    } catch {
      // ignore transient error
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const res = await api.markAllAlertsRead();
      onAlertsUpdated(res.alerts);
    } catch {
      // ignore
    }
  };

  const handleDeleteAlert = async (id: string) => {
    try {
      await api.deleteAlert(id);
      onAlertsUpdated(alerts.filter((a) => a.id !== id));
    } catch {
      // ignore
    }
  };

  const getRuleDraft = (item: CompetitorItem) => {
    return (
      draftRules[item.id] || {
        targetPrice: String(item.alertConfig.targetPrice),
        dropPercentThreshold: String(item.alertConfig.dropPercentThreshold),
        enabled: item.alertConfig.enabled,
      }
    );
  };

  const setRuleField = (
    item: CompetitorItem,
    patch: Partial<{ targetPrice: string; dropPercentThreshold: string; enabled: boolean }>
  ) => {
    const cur = getRuleDraft(item);
    setDraftRules((prev) => ({
      ...prev,
      [item.id]: { ...cur, ...patch },
    }));
  };

  const handleSaveRule = async (item: CompetitorItem) => {
    const rule = getRuleDraft(item);
    const numTarget = Number(rule.targetPrice);
    const numDrop = Number(rule.dropPercentThreshold);
    if (!Number.isFinite(numTarget) || numTarget <= 0) return;

    setSavingId(item.id);
    try {
      const res = await api.updateItem(item.id, {
        alertConfig: {
          enabled: rule.enabled,
          targetPrice: numTarget,
          dropPercentThreshold: Number.isFinite(numDrop) && numDrop > 0 ? numDrop : 15,
        },
      });
      onItemUpdated(res.item);
      setDraftRules((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      onTriggerTestToast(`已保存「${item.title.slice(0, 16)}...」的降价提醒规则`);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Browser Notification Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#E2E8F0] bg-white px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            {notifStatus === 'granted' ? (
              <Bell className="h-4 w-4 text-[#16A34A]" />
            ) : (
              <BellOff className="h-4 w-4 text-[#64748B]" />
            )}
            应用内提醒中心与浏览器桌面弹窗
          </div>
          <p className="mt-1 text-xs text-[#64748B]">
            {notifStatus === 'granted'
              ? '浏览器通知已授权：每次录入或 AI 解析新报价跌破目标线时，将即时弹出桌面提醒并记录在下方。'
              : notifStatus === 'denied'
                ? '浏览器通知权限当前被拦截，请在浏览器地址栏权限设置中开启；应用内提醒中心仍正常运行。'
                : notifStatus === 'unsupported'
                  ? '当前运行环境不支持浏览器原生弹窗，所有降价预警将继续在应用内实时触发。'
                  : '点击右侧按钮授权浏览器桌面通知，便于及时获知同行降价动态。'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {notifStatus !== 'granted' && notifStatus !== 'unsupported' && (
            <button
              type="button"
              onClick={handleEnableBrowserNotif}
              className="rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E293B] whitespace-nowrap"
            >
              开启浏览器通知
            </button>
          )}
          <button
            type="button"
            onClick={handleSendTestAlert}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" />
            发送测试提醒
          </button>
        </div>
      </div>

      {/* Multi-Channel External Notification Webhooks */}
      <NotificationChannelsPanel onNotify={onTriggerTestToast} />

      {/* Gemini Intelligent Decision Advice Panel */}
      <section className="rounded-md border border-[#E2E8F0] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              AI 辅助决策建议
              {activeAiLabel && (
                <span className="ml-2 text-xs font-normal text-[#64748B]">
                  · 当前引擎：{activeAiLabel}
                </span>
              )}
            </h3>
            <p className="mt-0.5 text-xs text-[#64748B]">
              结合单品历史报价轨迹与全市场平均波动率，在竞品价格更新时给出「立即入手」「观望」或「等待反弹」的操作判断
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={selectedAdviceItemId}
              onChange={(e) => setSelectedAdviceItemId(e.target.value)}
              disabled={items.length === 0}
              aria-label="选择要分析的监控商品"
              className="max-w-xs rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:opacity-50"
            >
              {items.length === 0 ? (
                <option value="">暂无监控商品</option>
              ) : (
                items.map((it) => (
                  <option key={it.id} value={it.id}>
                    [{platformLabel(it.platform)} · ¥{it.currentPrice}] {it.title}
                  </option>
                ))
              )}
            </select>

            <button
              type="button"
              disabled={!selectedAdviceItemId || loadingAdviceId !== null}
              onClick={() => handleRequestAdvice(selectedAdviceItemId)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-45 whitespace-nowrap"
            >
              {loadingAdviceId !== null ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {loadingAdviceId !== null ? '分析波动率中...' : '辅助决策建议'}
            </button>
          </div>
        </div>

        {adviceError && (
          <div className="mt-4 flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{adviceError}</span>
          </div>
        )}

        {loadingAdviceId && loadingAdviceId === selectedAdviceItemId ? (
          <div className="mt-4 space-y-3 py-4">
            <div className="flex items-center gap-2 text-xs font-medium text-[#334155]">
              <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
              正在对比历史价格曲线与市场平均波动率，生成智能操作建议...
            </div>
            <div className="h-3 w-2/3 animate-pulse rounded bg-[#E2E8F0]" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-[#E2E8F0]" />
          </div>
        ) : activeAdvice ? (
          <div className="mt-4 space-y-4">
            {/* Verdict + Quantitative Metrics */}
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-2.5">
                  <span
                    className={`text-lg font-bold tracking-tight ${
                      actionStyle(activeAdvice.action).textClass
                    }`}
                  >
                    建议操作：{actionStyle(activeAdvice.action).label}
                  </span>
                  <span className="text-xs text-[#64748B]">·</span>
                  <span className="text-xs font-medium text-[#334155]">
                    {activeAdvice.timingSignal}
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-[#0F172A]">
                  {activeAdvice.summary}
                </p>
              </div>

              <span className="font-mono text-[11px] tabular-nums text-[#64748B] shrink-0">
                分析时间 {formatDateTime(activeAdvice.generatedAt)}
              </span>
            </div>

            {/* Key Volatility & Price Comparison Row */}
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#E2E8F0] bg-[#E2E8F0] sm:grid-cols-4">
              <div className="bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="text-[11px] text-[#64748B]">当前价 / 目标价</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                  ¥{activeAdvice.metrics.currentPrice} / ¥{activeAdvice.metrics.targetPrice}
                </div>
              </div>
              <div className="bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="text-[11px] text-[#64748B]">该品平均波动率</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                  {activeAdvice.metrics.itemVolatilityPct}%
                </div>
              </div>
              <div className="bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="text-[11px] text-[#64748B]">市场平均波动率</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                  {activeAdvice.metrics.marketAvgVolatilityPct}%
                </div>
              </div>
              <div className="bg-[#F8FAFC] px-3.5 py-2.5">
                <div className="text-[11px] text-[#64748B]">历史区间 / 市场中位</div>
                <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                  ¥{activeAdvice.metrics.itemHistoricalLow}–¥{activeAdvice.metrics.itemHistoricalHigh}{' '}
                  <span className="text-xs font-normal text-[#64748B]">
                    (中位 ¥{activeAdvice.metrics.marketMedianPrice})
                  </span>
                </div>
              </div>
            </div>

            {/* Rationale & Next Move */}
            <div className="grid grid-cols-1 gap-4 border-t border-[#E2E8F0] pt-4 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <div className="text-xs font-semibold text-[#334155]">核心判断依据</div>
                <ul className="mt-1.5 space-y-1.5 text-xs leading-relaxed text-[#475569]">
                  {activeAdvice.rationale.map((line, i) => (
                    <li key={i}>• {line}</li>
                  ))}
                </ul>
              </div>
              <div className="lg:col-span-5">
                <div className="text-xs font-semibold text-[#334155]">下一步执行建议</div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#0F172A]">
                  {activeAdvice.suggestedNextMove}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 py-4 text-xs text-[#64748B]">
            选择上方任意商品或点击下方任意降价预警行中的「辅助决策建议」，AI 将基于完整历史报价与市场平均波动率给出「立即入手」「观望」或「等待反弹」判断。
          </div>
        )}
      </section>

      {/* Triggered Alert Feed */}
      <section className="rounded-md border border-[#E2E8F0] bg-white">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            <span>降价触发记录</span>
            <span className="font-mono text-xs font-normal tabular-nums text-[#64748B]">
              共 {alerts.length} 条 · 未读 {unreadCount} 条
            </span>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              全部标为已读
            </button>
          )}
        </div>

        {alerts.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-[#64748B]">
            暂无降价预警记录。当你在雷达或收录抽屉中记录低于目标价的新报价时，系统会自动在此生成预警。
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {alerts.map((alert) => {
              const linkedItem = items.find((i) => i.id === alert.itemId);
              const cachedAdvice = adviceByItem[alert.itemId];
              const isAnalyzingThis = loadingAdviceId === alert.itemId;

              return (
                <div
                  key={alert.id}
                  className={`flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 ${
                    alert.read ? 'bg-white' : 'bg-[#F8FAFC]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span
                        className={`font-semibold ${
                          alert.read ? 'text-[#64748B]' : 'text-[#16A34A]'
                        }`}
                      >
                        {alert.read ? '已读' : '未读降价提醒'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{platformLabel(alert.platform)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatDateTime(alert.triggeredAt)}
                      </span>
                      {cachedAdvice && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-semibold ${actionStyle(cachedAdvice.action).textClass}`}
                          >
                            AI 建议：{cachedAdvice.action}
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-1 text-sm font-medium text-[#0F172A]">
                      {alert.itemTitle}
                    </div>
                    <div className="mt-0.5 text-xs text-[#475569]">{alert.reason}</div>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-sm font-semibold text-[#16A34A]">
                        ¥{alert.previousPrice} → ¥{alert.newPrice}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        目标价 ¥{alert.targetPrice}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      {linkedItem && (
                        <button
                          type="button"
                          disabled={loadingAdviceId !== null}
                          onClick={() => handleRequestAdvice(linkedItem.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#2563EB] hover:bg-[#F8FAFC] disabled:opacity-45 whitespace-nowrap"
                        >
                          {isAnalyzingThis ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Sparkles className="h-3 w-3" />
                          )}
                          辅助决策建议
                        </button>
                      )}
                      {linkedItem && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!alert.read) handleMarkRead(alert.id);
                            onOpenItem(linkedItem);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                        >
                          看走势
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                      {!alert.read && (
                        <button
                          type="button"
                          onClick={() => handleMarkRead(alert.id)}
                          className="text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          标为已读
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteAlert(alert.id)}
                        className="p-1 text-[#94A3B8] hover:text-[#DC2626]"
                        aria-label="删除提醒"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Alert Rules Management Table */}
      <section className="overflow-hidden rounded-md border border-[#E2E8F0] bg-white">
        <div className="border-b border-[#E2E8F0] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#0F172A]">各商品监控阈值规则</h3>
          <p className="mt-0.5 text-xs text-[#64748B]">
            可随时调整每款竞品的目标降价线或单次跌幅百分比，修改后点击右侧保存即生效
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] font-medium text-[#64748B]">
                <th className="px-4 py-3">竞品标题</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">当前报价</th>
                <th className="px-4 py-3 whitespace-nowrap">目标提醒价 (≤ ¥)</th>
                <th className="px-4 py-3 whitespace-nowrap">单次跌幅阈值 (≥ %)</th>
                <th className="px-4 py-3 whitespace-nowrap">监控开关</th>
                <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {items.map((item) => {
                const draft = getRuleDraft(item);
                const stats = calcItemPriceStats(item);
                const dirty = Boolean(draftRules[item.id]);
                const cachedAdvice = adviceByItem[item.id];

                return (
                  <tr key={item.id} className="hover:bg-[#F8FAFC]/60">
                    <td className="max-w-sm px-4 py-3">
                      <div className="truncate font-medium text-[#0F172A]">{item.title}</div>
                      <div className="mt-0.5 text-[#64748B]">
                        {platformLabel(item.platform)} · {item.category}
                        {stats.isAtOrBelowTarget && (
                          <span className="ml-2 font-medium text-[#16A34A]">· 已达目标价</span>
                        )}
                        {cachedAdvice && (
                          <span
                            className={`ml-2 font-medium ${actionStyle(cachedAdvice.action).textClass}`}
                          >
                            · AI：{cachedAdvice.action}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-[#0F172A] whitespace-nowrap">
                      ¥{item.currentPrice}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <input
                        type="number"
                        min="1"
                        value={draft.targetPrice}
                        onChange={(e) => setRuleField(item, { targetPrice: e.target.value })}
                        className="w-24 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <input
                        type="number"
                        min="1"
                        max="90"
                        value={draft.dropPercentThreshold}
                        onChange={(e) =>
                          setRuleField(item, { dropPercentThreshold: e.target.value })
                        }
                        className="w-20 rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[#334155]">
                        <input
                          type="checkbox"
                          checked={draft.enabled}
                          onChange={(e) => setRuleField(item, { enabled: e.target.checked })}
                          className="h-4 w-4 accent-[#0F172A]"
                        />
                        {draft.enabled ? '监控中' : '已暂停'}
                      </label>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={loadingAdviceId !== null}
                          onClick={() => handleRequestAdvice(item.id)}
                          className="font-medium text-[#2563EB] hover:underline disabled:opacity-45 whitespace-nowrap"
                        >
                          辅助决策建议
                        </button>
                        <button
                          type="button"
                          disabled={!dirty || savingId === item.id}
                          onClick={() => handleSaveRule(item)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40"
                        >
                          {savingId === item.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          保存
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
