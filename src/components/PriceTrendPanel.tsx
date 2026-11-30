import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, ExternalLink, Plus } from 'lucide-react';
import type { CompetitorItem } from '../types';
import {
  calcItemPriceStats,
  formatDateShort,
  formatDateTime,
  platformLabel,
} from '../lib/api';

interface PriceTrendPanelProps {
  items: CompetitorItem[];
  allItems: CompetitorItem[];
  focusedItemId: string | null;
  comparedIds: string[];
  onChangeFocusedItem: (id: string) => void;
  onClearCompared: () => void;
  onOpenDetail: (item: CompetitorItem) => void;
  onOpenCaptureUpdate: (itemId: string) => void;
}

const SERIES_COLORS = ['#0F172A', '#2563EB', '#16A34A', '#D97706', '#7C3AED', '#0891B2'];

export default function PriceTrendPanel({
  items,
  allItems,
  focusedItemId,
  comparedIds,
  onChangeFocusedItem,
  onClearCompared,
  onOpenDetail,
  onOpenCaptureUpdate,
}: PriceTrendPanelProps) {
  const [chartMode, setChartMode] = useState<'single' | 'compare'>('single');
  const [rangeDays, setRangeDays] = useState<'all' | 30 | 14>('all');
  const [hiddenCompareIds, setHiddenCompareIds] = useState<string[]>([]);

  const activeItem = useMemo(() => {
    if (!items.length) return null;
    return items.find((i) => i.id === focusedItemId) || items[0];
  }, [items, focusedItemId]);

  useEffect(() => {
    if (activeItem && activeItem.id !== focusedItemId) {
      onChangeFocusedItem(activeItem.id);
    }
  }, [activeItem, focusedItemId, onChangeFocusedItem]);

  // Automatically jump into multi-item overlay mode when user toggles "显示对比"
  useEffect(() => {
    if (comparedIds.length > 0 && allItems.length >= 2) {
      setChartMode('compare');
      setHiddenCompareIds([]);
    }
  }, [comparedIds, allItems.length]);

  const cutoffMs = useMemo(() => {
    if (rangeDays === 'all') return 0;
    return Date.now() - rangeDays * 24 * 60 * 60 * 1000;
  }, [rangeDays]);

  // Single-item Recharts dataset
  const singleChartData = useMemo(() => {
    if (!activeItem) return [];
    const pts = activeItem.priceHistory.filter(
      (pt) => cutoffMs === 0 || new Date(pt.recordedAt).getTime() >= cutoffMs
    );
    const sourcePts = pts.length > 0 ? pts : activeItem.priceHistory;
    return sourcePts.map((pt) => ({
      date: formatDateShort(pt.recordedAt),
      fullDate: formatDateTime(pt.recordedAt),
      price: pt.price,
      note: pt.note || '',
    }));
  }, [activeItem, cutoffMs]);

  // Multi-item comparison dataset: honor user's "显示对比" selections first
  const { compareItems, compareDescription } = useMemo(() => {
    const selected = comparedIds
      .map((id) => allItems.find((it) => it.id === id))
      .filter((it): it is CompetitorItem => Boolean(it));

    if (selected.length >= 2) {
      return {
        compareItems: selected.slice(0, 6),
        compareDescription: `已按列表「显示对比」开关叠加 ${Math.min(selected.length, 6)} 款竞品走势，点击下方图例可显隐单条曲线`,
      };
    }

    if (selected.length === 1) {
      const base = selected[0];
      const sameCategory = allItems.filter(
        (it) => it.id !== base.id && it.category === base.category
      );
      if (sameCategory.length > 0) {
        const list = [base, ...sameCategory.slice(0, 4)];
        return {
          compareItems: list,
          compareDescription: `已自动叠加同赛道「${base.category}」共 ${list.length} 款竞品价格走势，继续开启其他商品开关可自由增删`,
        };
      }
      const nearestPeers = allItems
        .filter((it) => it.id !== base.id)
        .sort(
          (a, b) =>
            Math.abs(a.currentPrice - base.currentPrice) -
            Math.abs(b.currentPrice - base.currentPrice)
        )
        .slice(0, 3);
      const list = [base, ...nearestPeers];
      return {
        compareItems: list,
        compareDescription: `「${base.category}」赛道当前仅 1 款，已自动叠加 ${nearestPeers.length} 款相近价位竞品作市场热度参照`,
      };
    }

    const fallback = items.slice(0, 5);
    return {
      compareItems: fallback,
      compareDescription: `同屏叠加展示当前筛选结果前 ${fallback.length} 款竞品的价格变化轨迹，或开启下方商品「显示对比」自定义组合`,
    };
  }, [comparedIds, allItems, items]);

  const compareChartData = useMemo(() => {
    const dateBuckets = new Map<string, Record<string, string | number>>();

    compareItems.forEach((item) => {
      const pts = item.priceHistory.filter(
        (pt) => cutoffMs === 0 || new Date(pt.recordedAt).getTime() >= cutoffMs
      );
      const effectivePts = pts.length > 0 ? pts : item.priceHistory;
      effectivePts.forEach((pt) => {
        const dayKey = new Date(pt.recordedAt).toISOString().slice(0, 10);
        const existing = dateBuckets.get(dayKey) || {
          dayKey,
          date: formatDateShort(pt.recordedAt),
        };
        existing[item.id] = pt.price;
        dateBuckets.set(dayKey, existing);
      });
    });

    return Array.from(dateBuckets.values()).sort((a, b) =>
      String(a.dayKey).localeCompare(String(b.dayKey))
    );
  }, [compareItems, cutoffMs]);

  const compareStats = useMemo(() => {
    const visible = compareItems.filter((it) => !hiddenCompareIds.includes(it.id));
    if (!visible.length) return { avg: 0, min: 0, dropping: 0, total: 0 };
    const prices = visible.map((it) => it.currentPrice);
    const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
    const min = Math.min(...prices);
    const dropping = visible.filter((it) => calcItemPriceStats(it).changeAmount < 0).length;
    return { avg, min, dropping, total: visible.length };
  }, [compareItems, hiddenCompareIds]);

  if (!activeItem) return null;

  const stats = calcItemPriceStats(activeItem);
  const singleMinY = Math.max(
    0,
    Math.floor(Math.min(stats.min, activeItem.alertConfig.targetPrice) * 0.85)
  );
  const singleMaxY = Math.ceil(
    Math.max(stats.max, activeItem.alertConfig.targetPrice) * 1.12
  );

  const toggleCompareSeries = (id: string) => {
    setHiddenCompareIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  return (
    <section className="rounded-md border border-[#E2E8F0] bg-white p-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold text-[#0F172A] whitespace-nowrap">
              历史价格波动曲线
            </h2>

            {/* Mode switcher */}
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-0.5">
              <button
                type="button"
                onClick={() => setChartMode('single')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                  chartMode === 'single'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                单品走势
              </button>
              <button
                type="button"
                disabled={allItems.length < 2}
                onClick={() => setChartMode('compare')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
                  chartMode === 'compare'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                多品同屏对比{comparedIds.length > 0 ? ` (${comparedIds.length})` : ''}
              </button>
            </div>

            {/* Range filter */}
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-0.5">
              {(
                [
                  ['all', '全部'],
                  [30, '近 30 天'],
                  [14, '近 14 天'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={String(val)}
                  type="button"
                  onClick={() => setRangeDays(val)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                    rangeDays === val
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {chartMode === 'single' ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <select
                value={activeItem.id}
                onChange={(e) => onChangeFocusedItem(e.target.value)}
                aria-label="选择要查看价格曲线的商品"
                className="max-w-md rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    [{platformLabel(it.platform)} · ¥{it.currentPrice}] {it.title}
                  </option>
                ))}
              </select>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                <span>{platformLabel(activeItem.platform)}</span>
                <span aria-hidden="true">·</span>
                <span>{activeItem.category}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {activeItem.priceHistory.length} 次价格记录
                </span>
              </div>
            </div>
          ) : (
            <p className="mt-2.5 text-xs text-[#64748B]">{compareDescription}</p>
          )}
        </div>

        {/* Compare-mode market heat summary & reset */}
        {chartMode === 'compare' && (
          <div className="flex flex-wrap items-center gap-5 shrink-0">
            <div className="flex items-center gap-4 text-right font-mono tabular-nums">
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">对比均价</div>
                <div className="text-base font-semibold text-[#0F172A]">
                  {compareStats.total ? `¥${compareStats.avg}` : '—'}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">区间最低</div>
                <div className="text-sm font-semibold text-[#16A34A]">
                  {compareStats.total ? `¥${compareStats.min}` : '—'}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">降价占比</div>
                <div className="text-xs font-medium text-[#334155]">
                  {compareStats.dropping} / {compareStats.total} 款
                </div>
              </div>
            </div>

            {comparedIds.length > 0 && (
              <button
                type="button"
                onClick={onClearCompared}
                className="rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                清空已选对比
              </button>
            )}
          </div>
        )}

        {/* Single-item live metrics & actions */}
        {chartMode === 'single' && (
          <div className="flex flex-wrap items-center gap-5 shrink-0">
            <div className="flex items-center gap-4 text-right font-mono tabular-nums">
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">当前价</div>
                <div className="text-base font-semibold text-[#0F172A]">
                  ¥{activeItem.currentPrice}
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">累计波动</div>
                <div
                  className={`inline-flex items-center text-sm font-semibold ${
                    stats.changeAmount < 0
                      ? 'text-[#16A34A]'
                      : stats.changeAmount > 0
                        ? 'text-[#DC2626]'
                        : 'text-[#64748B]'
                  }`}
                >
                  {stats.changeAmount < 0 ? (
                    <ArrowDownRight className="mr-0.5 h-3.5 w-3.5" />
                  ) : stats.changeAmount > 0 ? (
                    <ArrowUpRight className="mr-0.5 h-3.5 w-3.5" />
                  ) : null}
                  {stats.changeAmount > 0 ? '+' : ''}
                  {stats.changePercent}%
                </div>
              </div>
              <div>
                <div className="font-sans text-[11px] text-[#64748B]">最低 / 最高</div>
                <div className="text-xs font-medium text-[#334155]">
                  ¥{stats.min} / ¥{stats.max}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenCaptureUpdate(activeItem.id)}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                记新价
              </button>
              <button
                type="button"
                onClick={() => onOpenDetail(activeItem)}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                详情与文案
                <ExternalLink className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Chart Canvas */}
      <div className="mt-4 h-64 w-full">
        {chartMode === 'single' ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={singleChartData}
              margin={{ top: 12, right: 20, left: -12, bottom: 0 }}
            >
              <defs>
                <linearGradient id="radarSinglePriceFill" x1="0" y1="0" x2="0" y2="1">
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
                domain={[singleMinY, singleMaxY]}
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
                      <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#64748B]">
                        {pt.fullDate}
                      </div>
                      {pt.note && <div className="mt-1 text-[#334155]">{pt.note}</div>}
                    </div>
                  );
                }}
              />
              {activeItem.alertConfig.enabled && (
                <ReferenceLine
                  y={activeItem.alertConfig.targetPrice}
                  stroke="#DC2626"
                  strokeDasharray="4 4"
                  label={{
                    value: `目标提醒价 ¥${activeItem.alertConfig.targetPrice}`,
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
                fill="url(#radarSinglePriceFill)"
                dot={{ r: 3.5, fill: '#0F172A', strokeWidth: 0 }}
                activeDot={{ r: 5, fill: '#2563EB', stroke: '#FFFFFF', strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={compareChartData}
              margin={{ top: 12, right: 20, left: -12, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11, fill: '#64748B' }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748B' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `¥${v}`}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  return (
                    <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs shadow-sm space-y-1">
                      <div className="font-mono font-medium tabular-nums text-[#64748B]">
                        {label}
                      </div>
                      {payload.map((entry) => {
                        const it = compareItems.find((c) => c.id === entry.dataKey);
                        if (!it) return null;
                        return (
                          <div
                            key={it.id}
                            className="flex items-center justify-between gap-4"
                          >
                            <span className="max-w-[200px] truncate text-[#334155]">
                              <span
                                className="mr-1.5 inline-block h-2 w-2 rounded-full"
                                style={{ backgroundColor: entry.color }}
                              />
                              {it.title}
                            </span>
                            <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                              ¥{entry.value}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              {compareItems.map((it, idx) => {
                if (hiddenCompareIds.includes(it.id)) return null;
                return (
                  <Line
                    key={it.id}
                    type="monotone"
                    dataKey={it.id}
                    name={it.title}
                    stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                    strokeWidth={2}
                    connectNulls
                    dot={{ r: 3, strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Interactive Legend for Compare Mode */}
      {chartMode === 'compare' && (
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-[#E2E8F0] pt-3 text-xs">
          {compareItems.map((it, idx) => {
            const hidden = hiddenCompareIds.includes(it.id);
            const color = SERIES_COLORS[idx % SERIES_COLORS.length];
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => toggleCompareSeries(it.id)}
                className={`inline-flex items-center gap-1.5 transition-opacity ${
                  hidden ? 'opacity-40 line-through' : 'opacity-100'
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-xs"
                  style={{ backgroundColor: color }}
                />
                <span className="max-w-[200px] truncate text-[#334155]">
                  [{platformLabel(it.platform)}] {it.title}
                </span>
                <span className="font-mono font-medium tabular-nums text-[#0F172A]">
                  ¥{it.currentPrice}
                </span>
                {it.salesSignal && (
                  <span className="text-[11px] text-[#64748B]">· {it.salesSignal}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
