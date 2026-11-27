import React, { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  Bell,
  ExternalLink,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { CompetitorItem, PriceAlertEvent } from '../types';
import {
  api,
  calcItemPriceStats,
  formatDateShort,
  formatDateTime,
  platformLabel,
} from '../lib/api';

interface ItemDetailDrawerProps {
  item: CompetitorItem | null;
  onClose: () => void;
  onItemUpdated: (item: CompetitorItem) => void;
  onPriceRecorded: (item: CompetitorItem, alert: PriceAlertEvent | null) => void;
  onItemDeleted: (id: string) => void;
  onSendToWorkbench: (itemId: string) => void;
}

export default function ItemDetailDrawer({
  item,
  onClose,
  onItemUpdated,
  onPriceRecorded,
  onItemDeleted,
  onSendToWorkbench,
}: ItemDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<'description' | 'analysis' | 'history'>('description');
  const [quickPrice, setQuickPrice] = useState('');
  const [quickNote, setQuickNote] = useState('');
  const [recording, setRecording] = useState(false);

  const [targetPrice, setTargetPrice] = useState('');
  const [dropPct, setDropPct] = useState('');
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [savingAlert, setSavingAlert] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item) {
      setQuickPrice(String(item.currentPrice));
      setQuickNote('');
      setTargetPrice(String(item.alertConfig.targetPrice));
      setDropPct(String(item.alertConfig.dropPercentThreshold));
      setAlertEnabled(item.alertConfig.enabled);
      setConfirmDelete(false);
      setError(null);
    }
  }, [item]);

  if (!item) return null;

  const stats = calcItemPriceStats(item);

  const chartData = item.priceHistory.map((pt) => ({
    date: formatDateShort(pt.recordedAt),
    fullDate: formatDateTime(pt.recordedAt),
    price: pt.price,
    note: pt.note || '',
  }));

  const minY = Math.max(
    0,
    Math.floor(Math.min(stats.min, item.alertConfig.targetPrice) * 0.85)
  );
  const maxY = Math.ceil(Math.max(stats.max, item.alertConfig.targetPrice) * 1.12);

  const handleRecordPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const num = Number(quickPrice);
    if (!Number.isFinite(num) || num <= 0) {
      setError('请输入有效的报价金额');
      return;
    }
    setRecording(true);
    try {
      const res = await api.recordPrice(item.id, {
        price: num,
        note: quickNote.trim() || '日常巡检打卡',
        source: 'manual',
      });
      onPriceRecorded(res.item, res.triggeredAlert);
      setQuickNote('');
    } catch (err) {
      setError((err as Error).message || '记录报价失败');
    } finally {
      setRecording(false);
    }
  };

  const handleSaveAlertRule = async () => {
    setError(null);
    const numTarget = Number(targetPrice);
    const numDrop = Number(dropPct);
    if (!Number.isFinite(numTarget) || numTarget <= 0) {
      setError('目标提醒价必须为正数');
      return;
    }
    setSavingAlert(true);
    try {
      const res = await api.updateItem(item.id, {
        alertConfig: {
          enabled: alertEnabled,
          targetPrice: numTarget,
          dropPercentThreshold: Number.isFinite(numDrop) && numDrop > 0 ? numDrop : 15,
        },
      });
      onItemUpdated(res.item);
    } catch (err) {
      setError((err as Error).message || '保存提醒规则失败');
    } finally {
      setSavingAlert(false);
    }
  };

  const handleAnalyzeCopy = async () => {
    setError(null);
    setAnalyzing(true);
    try {
      const res = await api.analyzeCopyAI(item.id);
      onItemUpdated(res.item);
      setActiveTab('analysis');
    } catch (err) {
      setError((err as Error).message || 'AI 拆解文案失败');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await api.deleteItem(item.id);
      onItemDeleted(item.id);
      onClose();
    } catch (err) {
      setError((err as Error).message || '删除失败');
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#0F172A]/35">
      <div className="flex h-full w-full max-w-3xl flex-col border-l border-[#E2E8F0] bg-white">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
              <span className="font-medium text-[#0F172A]">{platformLabel(item.platform)}</span>
              <span aria-hidden="true">·</span>
              <span>{item.category}</span>
              <span aria-hidden="true">·</span>
              <span>卖家：{item.sellerName}</span>
              {item.salesSignal && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{item.salesSignal}</span>
                </>
              )}
            </div>
            <h2 className="mt-1 text-base font-semibold leading-snug text-[#0F172A]">
              {item.title}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {item.sourceUrl && (
              <a
                href={item.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#E2E8F0] px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
              >
                原链接
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
              aria-label="关闭详情"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {error && (
            <div className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Price Metrics Strip */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-[#E2E8F0] bg-[#E2E8F0] sm:grid-cols-4">
            <div className="bg-white p-3.5">
              <div className="text-xs text-[#64748B]">当前报价</div>
              <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#0F172A]">
                ¥{item.currentPrice}
              </div>
            </div>
            <div className="bg-white p-3.5">
              <div className="text-xs text-[#64748B]">累计波动</div>
              <div
                className={`mt-1 font-mono text-xl font-semibold tabular-nums ${
                  stats.changeAmount < 0
                    ? 'text-[#16A34A]'
                    : stats.changeAmount > 0
                      ? 'text-[#DC2626]'
                      : 'text-[#475569]'
                }`}
              >
                {stats.changeAmount > 0 ? '+' : ''}
                {stats.changePercent}%
              </div>
            </div>
            <div className="bg-white p-3.5">
              <div className="text-xs text-[#64748B]">历史区间</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#0F172A]">
                ¥{stats.min} – ¥{stats.max}
              </div>
            </div>
            <div className="bg-white p-3.5">
              <div className="text-xs text-[#64748B]">目标预警价</div>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono text-base font-semibold tabular-nums">
                <span className="text-[#0F172A]">¥{item.alertConfig.targetPrice}</span>
                <span
                  className={`font-sans text-xs font-medium ${
                    stats.isAtOrBelowTarget ? 'text-[#16A34A]' : 'text-[#64748B]'
                  }`}
                >
                  {stats.isAtOrBelowTarget ? '已达标' : `差 ¥${stats.distanceToTarget}`}
                </span>
              </div>
            </div>
          </div>

          {/* Price History Chart */}
          <div className="rounded-md border border-[#E2E8F0] bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-[#0F172A]">价格波动趋势</h3>
                <p className="text-xs text-[#64748B]">
                  共 {item.priceHistory.length} 次采样 · 虚线为目标降价预警线（¥
                  {item.alertConfig.targetPrice}）
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSendToWorkbench(item.id)}
                className="rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:bg-[#F8FAFC]"
              >
                以此品参考上架文案
              </button>
            </div>

            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="priceFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563EB" stopOpacity={0.14} />
                      <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={{ stroke: '#E2E8F0' }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[minY, maxY]}
                    tick={{ fontSize: 11, fill: '#64748B' }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) => `¥${v}`}
                  />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const pt = payload[0].payload;
                      return (
                        <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs shadow-sm">
                          <div className="font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                            ¥{pt.price}
                          </div>
                          <div className="mt-0.5 text-[#64748B]">{pt.fullDate}</div>
                          {pt.note && <div className="mt-1 text-[#334155]">{pt.note}</div>}
                        </div>
                      );
                    }}
                  />
                  {item.alertConfig.enabled && (
                    <ReferenceLine
                      y={item.alertConfig.targetPrice}
                      stroke="#DC2626"
                      strokeDasharray="4 4"
                      label={{
                        value: `目标价 ¥${item.alertConfig.targetPrice}`,
                        position: 'insideTopRight',
                        fill: '#DC2626',
                        fontSize: 11,
                      }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="price"
                    stroke="#0F172A"
                    strokeWidth={2}
                    fill="url(#priceFill)"
                    dot={{ r: 3.5, fill: '#0F172A', strokeWidth: 0 }}
                    activeDot={{ r: 5, fill: '#2563EB', stroke: '#FFFFFF', strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Quick Record New Price Bar */}
            <form
              onSubmit={handleRecordPrice}
              className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-3.5"
            >
              <span className="text-xs font-medium text-[#334155]">快速登记新报价：</span>
              <input
                type="number"
                step="0.01"
                min="1"
                value={quickPrice}
                onChange={(e) => setQuickPrice(e.target.value)}
                placeholder="今日价格"
                className="w-24 rounded-md border border-[#CBD5E1] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              />
              <input
                type="text"
                value={quickNote}
                onChange={(e) => setQuickNote(e.target.value)}
                placeholder="变动说明（如：晚间调价 / 降价引流）"
                className="min-w-[180px] flex-1 rounded-md border border-[#CBD5E1] px-2.5 py-1.5 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              />
              <button
                type="submit"
                disabled={recording}
                className="inline-flex items-center gap-1 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
              >
                {recording ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                记一笔并检测降价
              </button>
            </form>
          </div>

          {/* Inline Alert Rule Editor */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                <Bell className="h-3.5 w-3.5 text-[#475569]" />
                降价提醒规则
              </span>
              <label className="inline-flex items-center gap-1.5 text-[#334155]">
                <span>目标价 ≤ ¥</span>
                <input
                  type="number"
                  min="1"
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  className="w-20 rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs tabular-nums text-[#0F172A]"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-[#334155]">
                <span>或单次降幅 ≥</span>
                <input
                  type="number"
                  min="1"
                  max="90"
                  value={dropPct}
                  onChange={(e) => setDropPct(e.target.value)}
                  className="w-16 rounded border border-[#CBD5E1] bg-white px-2 py-1 font-mono text-xs tabular-nums text-[#0F172A]"
                />
                <span>%</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[#334155]">
                <input
                  type="checkbox"
                  checked={alertEnabled}
                  onChange={(e) => setAlertEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#0F172A]"
                />
                开启监控
              </label>
            </div>
            <button
              type="button"
              onClick={handleSaveAlertRule}
              disabled={savingAlert}
              className="rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
            >
              {savingAlert ? '保存中...' : '保存规则'}
            </button>
          </div>

          {/* Tabs: Description / AI Analysis / Snapshot Log */}
          <div>
            <div className="flex items-center justify-between border-b border-[#E2E8F0]">
              <div className="flex items-center gap-5">
                {(
                  [
                    ['description', '商品描述与套餐'],
                    ['analysis', 'AI 文案拆解'],
                    ['history', `报价快照 (${item.priceHistory.length})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`border-b-2 pb-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      activeTab === key
                        ? 'border-[#0F172A] text-[#0F172A]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={analyzing}
                onClick={handleAnalyzeCopy}
                className="mb-1.5 inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline disabled:opacity-50"
              >
                {analyzing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {analyzing ? 'AI 深度拆解中...' : '重新 AI 拆解文案'}
              </button>
            </div>

            {activeTab === 'description' && (
              <div className="mt-4 space-y-5">
                {item.serviceTiers.length > 0 && (
                  <div>
                    <h4 className="mb-2 text-xs font-semibold text-[#334155]">套餐与报价阶梯</h4>
                    <div className="overflow-hidden rounded-md border border-[#E2E8F0]">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                          <tr>
                            <th className="px-3 py-2 font-medium">档位名称</th>
                            <th className="px-3 py-2 font-medium">包含服务范围</th>
                            <th className="px-3 py-2 text-right font-medium">报价</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {item.serviceTiers.map((tier, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2.5 font-medium text-[#0F172A]">
                                {tier.name}
                              </td>
                              <td className="px-3 py-2.5 text-[#475569]">{tier.scope}</td>
                              <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0F172A]">
                                ¥{tier.price}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <div>
                  <h4 className="mb-2 text-xs font-semibold text-[#334155]">商品原始详情描述</h4>
                  <div className="whitespace-pre-wrap rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-sm leading-relaxed text-[#1E293B]">
                    {item.description || '暂未录入详细描述原文。'}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'analysis' && (
              <div className="mt-4">
                {item.copyBreakdown ? (
                  <div className="space-y-4">
                    <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                      <div className="text-xs font-semibold text-[#0F172A]">
                        可切入的差异化空位（针对你的远程排错卖法）
                      </div>
                      <p className="mt-1.5 text-sm leading-relaxed text-[#1E293B]">
                        {item.copyBreakdown.differentiationGap}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="rounded-md border border-[#E2E8F0] p-4">
                        <div className="text-xs font-semibold text-[#0F172A]">开头痛点钩子</div>
                        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#475569]">
                          {item.copyBreakdown.painHooks.map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-md border border-[#E2E8F0] p-4">
                        <div className="text-xs font-semibold text-[#0F172A]">交付方式与信任保障</div>
                        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#475569]">
                          {item.copyBreakdown.deliveryGuarantees.map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-md border border-[#E2E8F0] p-4">
                        <div className="text-xs font-semibold text-[#0F172A]">防扯皮与边界条款</div>
                        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#475569]">
                          {item.copyBreakdown.antiDisputeClauses.map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="rounded-md border border-[#E2E8F0] p-4">
                        <div className="text-xs font-semibold text-[#0F172A]">促单与定价锚点</div>
                        <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-[#475569]">
                          {item.copyBreakdown.conversionTriggers.map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-8 text-center">
                    <p className="text-sm text-[#475569]">该商品尚未生成 AI 深度文案拆解</p>
                    <button
                      type="button"
                      disabled={analyzing}
                      onClick={handleAnalyzeCopy}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      立即使用 AI 拆解描述卖点
                    </button>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'history' && (
              <div className="mt-4 overflow-hidden rounded-md border border-[#E2E8F0]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B]">
                    <tr>
                      <th className="px-3 py-2 font-medium">采集时间</th>
                      <th className="px-3 py-2 font-medium">来源</th>
                      <th className="px-3 py-2 font-medium">说明备注</th>
                      <th className="px-3 py-2 text-right font-medium">报价</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0]">
                    {[...item.priceHistory].reverse().map((pt) => (
                      <tr key={pt.id}>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#475569]">
                          {formatDateTime(pt.recordedAt)}
                        </td>
                        <td className="px-3 py-2.5 text-[#64748B]">
                          {pt.source === 'ai_capture'
                            ? 'AI 图文解析'
                            : pt.source === 'manual'
                              ? '手动打卡'
                              : '初始基准'}
                        </td>
                        <td className="px-3 py-2.5 text-[#334155]">{pt.note || '—'}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0F172A]">
                          ¥{pt.price}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Footer Danger Action */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3">
          <span className="font-mono text-xs tabular-nums text-[#64748B]">
            最近更新：{formatDateTime(item.updatedAt)}
          </span>
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#DC2626]">确认删除该竞品及历史记录？</span>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#334155]"
              >
                取消
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="rounded bg-[#DC2626] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#B91C1C]"
              >
                {deleting ? '删除中...' : '确认删除'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#DC2626]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除监控
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
