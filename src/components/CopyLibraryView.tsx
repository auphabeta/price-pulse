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
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckSquare,
  Columns2,
  Loader2,
  Search,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { CompetitorItem, Platform } from '../types';
import {
  api,
  calcItemPriceStats,
  formatDateShort,
  formatDateTime,
  platformLabel,
} from '../lib/api';
import CompetitorRadarPanel from './CompetitorRadarPanel';

interface CopyLibraryViewProps {
  items: CompetitorItem[];
  onItemUpdated: (item: CompetitorItem) => void;
  onSendToWorkbench: (itemIds: string[]) => void;
}

const COMPARE_COLORS = ['#0F172A', '#2563EB', '#16A34A'];

export default function CopyLibraryView({
  items,
  onItemUpdated,
  onSendToWorkbench,
}: CopyLibraryViewProps) {
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [search, setSearch] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>(() =>
    items.slice(0, Math.min(3, items.length)).map((i) => i.id)
  );
  const [viewMode, setViewMode] = useState<'browse' | 'compare'>('browse');
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Keep compareIds valid as items load or get deleted
  useEffect(() => {
    setCompareIds((prev) => {
      const valid = prev.filter((id) => items.some((it) => it.id === id));
      if (valid.length > 0) return valid;
      return items.slice(0, Math.min(2, items.length)).map((i) => i.id);
    });
  }, [items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (platformFilter !== 'all' && it.platform !== platformFilter) return false;
      if (
        q &&
        !it.title.toLowerCase().includes(q) &&
        !it.description.toLowerCase().includes(q) &&
        !it.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [items, platformFilter, search]);

  const compareItems = useMemo(
    () =>
      compareIds
        .map((id) => items.find((i) => i.id === id))
        .filter((x): x is CompetitorItem => Boolean(x)),
    [items, compareIds]
  );

  // Unified chronological dataset for overlaid Recharts LineChart
  const overlaidPriceData = useMemo(() => {
    const buckets = new Map<string, Record<string, string | number>>();
    compareItems.forEach((item) => {
      item.priceHistory.forEach((pt) => {
        const dayKey = new Date(pt.recordedAt).toISOString().slice(0, 10);
        const existing = buckets.get(dayKey) || {
          dayKey,
          date: formatDateShort(pt.recordedAt),
        };
        existing[item.id] = pt.price;
        buckets.set(dayKey, existing);
      });
    });
    return Array.from(buckets.values()).sort((a, b) =>
      String(a.dayKey).localeCompare(String(b.dayKey))
    );
  }, [compareItems]);

  const toggleCompare = (id: string) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const handleAnalyze = async (itemId: string) => {
    setError(null);
    setAnalyzingId(itemId);
    try {
      const res = await api.analyzeCopyAI(itemId);
      onItemUpdated(res.item);
    } catch (err) {
      setError((err as Error).message || 'AI 拆解文案失败');
    } finally {
      setAnalyzingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1">
            <button
              type="button"
              onClick={() => setViewMode('browse')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                viewMode === 'browse'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              全部原文与拆解 ({filtered.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('compare')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                viewMode === 'compare'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              多商品对比模式 ({compareItems.length}/3)
            </button>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1">
            {(
              [
                ['all', '全部'],
                ['xiaohongshu', '小红书'],
                ['xianyu', '闲鱼'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPlatformFilter(k)}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  platformFilter === k
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3">
          {compareItems.length > 0 && (
            <button
              type="button"
              onClick={() => onSendToWorkbench(compareItems.map((i) => i.id))}
              className="rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
            >
              将所选 {compareItems.length} 款带入上架工坊
            </button>
          )}
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索描述话术或痛点词..."
              className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      {/* Multi-Dimensional Competitor Comparison Radar & Pricing Strategy */}
      <CompetitorRadarPanel
        allItems={items}
        filteredItems={filtered}
        selectedIds={compareIds}
        onToggleSelect={toggleCompare}
        onSendToWorkbench={onSendToWorkbench}
        maxSelectable={3}
      />

      {viewMode === 'compare' ? (
        <div className="space-y-6">
          {/* In-Place Multi-Product Selector (max 3) */}
          <section className="rounded-md border border-[#E2E8F0] bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#0F172A]">
                勾选要并排对比的竞品（已选{' '}
                <span className="font-mono tabular-nums">{compareItems.length}</span> / 3 款）
              </div>
              {compareItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCompareIds([])}
                  className="text-xs text-[#64748B] hover:text-[#0F172A]"
                >
                  清空已选
                </button>
              )}
            </div>

            {filtered.length === 0 ? (
              <p className="mt-3 text-xs text-[#64748B]">当前筛选条件下没有可选竞品。</p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((item) => {
                  const selectedIndex = compareIds.indexOf(item.id);
                  const isSelected = selectedIndex >= 0;
                  const disabled = !isSelected && compareIds.length >= 3;
                  const color = isSelected
                    ? COMPARE_COLORS[selectedIndex % COMPARE_COLORS.length]
                    : undefined;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleCompare(item.id)}
                      className={`flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        isSelected
                          ? 'border-[#0F172A] bg-[#F8FAFC]'
                          : 'border-[#E2E8F0] bg-white hover:border-[#CBD5E1]'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare
                          className="mt-0.5 h-4 w-4 shrink-0"
                          style={{ color }}
                        />
                      ) : (
                        <Square className="mt-0.5 h-4 w-4 shrink-0 text-[#94A3B8]" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-medium text-[#0F172A]">
                          {item.title}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#64748B]">
                          <span>{platformLabel(item.platform)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                            ¥{item.currentPrice}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {compareItems.length < 2 ? (
            <div className="rounded-md border border-[#E2E8F0] bg-white px-6 py-14 text-center">
              <p className="text-sm font-medium text-[#0F172A]">
                请在上方至少勾选 2 款竞品（最多 3 款）开启并排对比
              </p>
              <p className="mt-1 text-xs text-[#64748B]">
                系统将同屏叠加其价格波动曲线，并逐项拆解对比 SKU 报价阶梯、痛点钩子、交付保障与差异机会。
              </p>
            </div>
          ) : (
            <>
              {/* Overlaid Historical Price Trend Chart (Recharts) */}
              <section className="rounded-md border border-[#E2E8F0] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
                  <div>
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      所选 {compareItems.length} 款竞品价格趋势同屏对比
                    </h3>
                    <p className="mt-0.5 text-xs text-[#64748B]">
                      直观比对不同平台同行的历史调价节奏与当前价格差
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    {compareItems.map((it, idx) => (
                      <span key={it.id} className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-xs"
                          style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                        />
                        <span className="max-w-[160px] truncate text-[#334155]">
                          {platformLabel(it.platform)} · {it.sellerName}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                          ¥{it.currentPrice}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 h-60 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={overlaidPriceData}
                      margin={{ top: 10, right: 20, left: -12, bottom: 0 }}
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
                      {compareItems.map((it, idx) => (
                        <Line
                          key={it.id}
                          type="monotone"
                          dataKey={it.id}
                          name={it.title}
                          stroke={COMPARE_COLORS[idx % COMPARE_COLORS.length]}
                          strokeWidth={2}
                          connectNulls
                          dot={{ r: 3.5, strokeWidth: 0 }}
                          activeDot={{ r: 5 }}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              {/* Side-by-Side Price & Copy Difference Matrix */}
              <div className="overflow-x-auto rounded-md border border-[#E2E8F0] bg-white">
                <table className="w-full min-w-[820px] border-collapse text-left align-top text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC]">
                      <th className="w-36 px-4 py-3.5 font-semibold text-[#475569]">对比维度</th>
                      {compareItems.map((it, idx) => {
                        const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                        const isAnalyzing = analyzingId === it.id;
                        return (
                          <th key={it.id} className="border-l border-[#E2E8F0] px-4 py-3.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-[11px] font-normal text-[#64748B]">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-xs"
                                  style={{ backgroundColor: color }}
                                />
                                <span>{platformLabel(it.platform)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{it.category}</span>
                                <span aria-hidden="true">·</span>
                                <span>{it.sellerName}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => toggleCompare(it.id)}
                                className="text-[#94A3B8] hover:text-[#0F172A]"
                                aria-label="移出对比"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                            <div className="mt-1.5 text-sm font-semibold leading-snug text-[#0F172A]">
                              {it.title}
                            </div>
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <span className="font-mono text-base font-semibold tabular-nums text-[#0F172A]">
                                ¥{it.currentPrice}
                              </span>
                              <button
                                type="button"
                                disabled={isAnalyzing}
                                onClick={() => handleAnalyze(it.id)}
                                className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline disabled:opacity-50 whitespace-nowrap"
                              >
                                {isAnalyzing ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3 w-3" />
                                )}
                                {isAnalyzing ? '拆解中...' : 'AI 重新拆解'}
                              </button>
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#E2E8F0]">
                    {/* Individual Price Trend & Volatility Row */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        单品价格趋势
                      </td>
                      {compareItems.map((it, idx) => {
                        const stats = calcItemPriceStats(it);
                        const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
                        const chartPts = it.priceHistory.map((p) => ({
                          date: formatDateShort(p.recordedAt),
                          fullDate: formatDateTime(p.recordedAt),
                          price: p.price,
                        }));
                        const minY = Math.max(
                          0,
                          Math.floor(Math.min(stats.min, it.alertConfig.targetPrice) * 0.85)
                        );
                        const maxY = Math.ceil(
                          Math.max(stats.max, it.alertConfig.targetPrice) * 1.12
                        );

                        return (
                          <td
                            key={it.id}
                            className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                          >
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                              <span
                                className={`inline-flex items-center font-semibold ${
                                  stats.changeAmount < 0
                                    ? 'text-[#16A34A]'
                                    : stats.changeAmount > 0
                                      ? 'text-[#DC2626]'
                                      : 'text-[#64748B]'
                                }`}
                              >
                                {stats.changeAmount < 0 ? (
                                  <ArrowDownRight className="mr-0.5 h-3 w-3" />
                                ) : stats.changeAmount > 0 ? (
                                  <ArrowUpRight className="mr-0.5 h-3 w-3" />
                                ) : null}
                                {stats.changeAmount > 0 ? '+' : ''}
                                {stats.changePercent}%
                              </span>
                              <span className="text-[#64748B]">
                                区间 ¥{stats.min}–¥{stats.max} · 目标 ¥{it.alertConfig.targetPrice}
                              </span>
                            </div>
                            <div className="h-24 w-full">
                              <ResponsiveContainer width="100%" height="100%">
                                <AreaChart
                                  data={chartPts}
                                  margin={{ top: 4, right: 6, left: -24, bottom: 0 }}
                                >
                                  <XAxis
                                    dataKey="date"
                                    tick={{ fontSize: 10, fill: '#94A3B8' }}
                                    axisLine={false}
                                    tickLine={false}
                                  />
                                  <YAxis
                                    domain={[minY, maxY]}
                                    tick={{ fontSize: 10, fill: '#94A3B8' }}
                                    axisLine={false}
                                    tickLine={false}
                                  />
                                  <Tooltip
                                    content={({ active, payload }) => {
                                      if (!active || !payload?.length) return null;
                                      const pt = payload[0].payload;
                                      return (
                                        <div className="rounded border border-[#E2E8F0] bg-white px-2 py-1 text-[11px] shadow-xs">
                                          <span className="font-mono font-semibold text-[#0F172A]">
                                            ¥{pt.price}
                                          </span>
                                          <span className="ml-1.5 text-[#64748B]">{pt.date}</span>
                                        </div>
                                      );
                                    }}
                                  />
                                  {it.alertConfig.enabled && (
                                    <ReferenceLine
                                      y={it.alertConfig.targetPrice}
                                      stroke="#DC2626"
                                      strokeDasharray="3 3"
                                    />
                                  )}
                                  <Area
                                    type="monotone"
                                    dataKey="price"
                                    stroke={color}
                                    strokeWidth={1.75}
                                    fill={color}
                                    fillOpacity={0.08}
                                    dot={{ r: 2.5, fill: color, strokeWidth: 0 }}
                                  />
                                </AreaChart>
                              </ResponsiveContainer>
                            </div>
                          </td>
                        );
                      })}
                    </tr>

                    {/* SKU Tiers */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        SKU 阶梯报价
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                        >
                          {it.serviceTiers.length > 0 ? (
                            <ul className="space-y-1.5">
                              {it.serviceTiers.map((t, i) => (
                                <li key={i}>
                                  <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                                    ¥{t.price}
                                  </span>{' '}
                                  — {t.name}
                                  {t.scope && (
                                    <div className="text-[11px] text-[#64748B]">{t.scope}</div>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#94A3B8]">单一报价 ¥{it.currentPrice}</span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Pain Hooks */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        开头痛点钩子
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                        >
                          {it.copyBreakdown?.painHooks?.length ? (
                            <ul className="space-y-1.5 leading-relaxed">
                              {it.copyBreakdown.painHooks.map((h, i) => (
                                <li key={i}>• {h}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#94A3B8]">点击列头「AI 重新拆解」提取</span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Delivery Guarantees */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        交付承诺与保障
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                        >
                          {it.copyBreakdown?.deliveryGuarantees?.length ? (
                            <ul className="space-y-1.5 leading-relaxed">
                              {it.copyBreakdown.deliveryGuarantees.map((h, i) => (
                                <li key={i}>• {h}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#94A3B8]">尚未拆解</span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Anti-Dispute Clauses */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        防扯皮边界条款
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                        >
                          {it.copyBreakdown?.antiDisputeClauses?.length ? (
                            <ul className="space-y-1.5 leading-relaxed">
                              {it.copyBreakdown.antiDisputeClauses.map((h, i) => (
                                <li key={i}>• {h}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#94A3B8]">尚未拆解</span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Conversion Triggers */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        促单转化锚点
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 text-[#334155]"
                        >
                          {it.copyBreakdown?.conversionTriggers?.length ? (
                            <ul className="space-y-1.5 leading-relaxed">
                              {it.copyBreakdown.conversionTriggers.map((h, i) => (
                                <li key={i}>• {h}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-[#94A3B8]">尚未拆解</span>
                          )}
                        </td>
                      ))}
                    </tr>

                    {/* Differentiation Gap */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        可反超差异空位
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] bg-[#F8FAFC]/70 px-4 py-3.5 leading-relaxed text-[#0F172A]"
                        >
                          {it.copyBreakdown?.differentiationGap || '点击列头「AI 重新拆解」生成'}
                        </td>
                      ))}
                    </tr>

                    {/* Full Original Description */}
                    <tr>
                      <td className="bg-[#F8FAFC] px-4 py-3.5 font-medium text-[#475569]">
                        完整描述原文
                      </td>
                      {compareItems.map((it) => (
                        <td
                          key={it.id}
                          className="border-l border-[#E2E8F0] px-4 py-3.5 whitespace-pre-wrap leading-relaxed text-[#475569]"
                        >
                          {it.description || '暂未录入原文'}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-md border border-[#E2E8F0] bg-white px-6 py-14 text-center text-xs text-[#64748B]">
          暂无符合筛选条件的竞品文案记录。
        </div>
      ) : (
        <div className="space-y-5">
          {filtered.map((item) => {
            const isSelected = compareIds.includes(item.id);
            const atLimit = !isSelected && compareIds.length >= 3;
            const isAnalyzing = analyzingId === item.id;

            return (
              <article
                key={item.id}
                className="rounded-md border border-[#E2E8F0] bg-white"
              >
                {/* Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] px-5 py-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                      <span className="font-medium text-[#0F172A]">
                        {platformLabel(item.platform)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.sellerName}</span>
                      {item.salesSignal && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.salesSignal}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-[#0F172A]">{item.title}</h3>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="font-mono text-lg font-semibold tabular-nums text-[#0F172A]">
                      ¥{item.currentPrice}
                    </span>
                    <button
                      type="button"
                      disabled={atLimit}
                      onClick={() => toggleCompare(item.id)}
                      title={atLimit ? '最多同时勾选 3 款商品对比' : undefined}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                        isSelected
                          ? 'border-[#0F172A] bg-[#0F172A] text-white'
                          : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare className="h-3.5 w-3.5" />
                      ) : (
                        <Square className="h-3.5 w-3.5" />
                      )}
                      {isSelected ? '已选入对比' : atLimit ? '已达3款上限' : '加入对比'}
                    </button>
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={() => handleAnalyze(item.id)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#2563EB] hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
                    >
                      {isAnalyzing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {isAnalyzing ? '拆解中...' : 'AI 深度拆解'}
                    </button>
                  </div>
                </div>

                {/* Split: Left Original Description, Right Anatomy Breakdown */}
                <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                  <div className="p-5 lg:col-span-6">
                    <div className="mb-2 text-xs font-semibold text-[#475569]">商品完整描述原文</div>
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#1E293B]">
                      {item.description || '暂未录入详细描述原文。'}
                    </div>
                    {item.serviceTiers.length > 0 && (
                      <div className="mt-4 border-t border-[#E2E8F0] pt-3.5">
                        <div className="mb-2 text-xs font-semibold text-[#475569]">标明套餐档位</div>
                        <div className="space-y-1.5 text-xs">
                          {item.serviceTiers.map((tier, idx) => (
                            <div key={idx} className="flex items-baseline justify-between gap-3">
                              <span className="text-[#334155]">
                                <strong className="font-medium text-[#0F172A]">{tier.name}</strong>
                                {tier.scope ? ` — ${tier.scope}` : ''}
                              </span>
                              <span className="shrink-0 font-mono font-semibold tabular-nums text-[#0F172A]">
                                ¥{tier.price}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="bg-[#F8FAFC]/60 p-5 lg:col-span-6">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#475569]">
                        结构化文案拆解与差异机会
                      </span>
                      <button
                        type="button"
                        onClick={() => onSendToWorkbench([item.id])}
                        className="text-xs font-medium text-[#2563EB] hover:underline"
                      >
                        带入上架工坊参考 →
                      </button>
                    </div>

                    {item.copyBreakdown ? (
                      <div className="space-y-3.5 text-xs">
                        <div>
                          <div className="font-semibold text-[#0F172A]">痛点钩子</div>
                          <ul className="mt-1 space-y-1 leading-relaxed text-[#475569]">
                            {item.copyBreakdown.painHooks.map((h, i) => (
                              <li key={i}>• {h}</li>
                            ))}
                          </ul>
                        </div>

                        <div>
                          <div className="font-semibold text-[#0F172A]">交付承诺与防扯皮边界</div>
                          <ul className="mt-1 space-y-1 leading-relaxed text-[#475569]">
                            {[
                              ...item.copyBreakdown.deliveryGuarantees,
                              ...item.copyBreakdown.antiDisputeClauses,
                            ].map((h, i) => (
                              <li key={i}>• {h}</li>
                            ))}
                          </ul>
                        </div>

                        <div className="border-t border-[#E2E8F0] pt-3">
                          <div className="font-semibold text-[#0F172A]">你可以如何差异化反超</div>
                          <p className="mt-1 leading-relaxed text-[#1E293B]">
                            {item.copyBreakdown.differentiationGap}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="py-8 text-center text-xs text-[#64748B]">
                        暂无拆解数据，点击右上角「AI 深度拆解」即可提炼痛点与差异切入点。
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
