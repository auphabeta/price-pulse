import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  Plus,
  Search,
  TrendingDown,
} from 'lucide-react';
import type { CompetitorItem, Platform, PriceAlertEvent, ServiceCategory } from '../types';
import {
  calcItemPriceStats,
  formatDateShort,
  platformLabel,
  SERVICE_CATEGORIES,
} from '../lib/api';
import PriceTrendPanel from './PriceTrendPanel';

interface RadarViewProps {
  items: CompetitorItem[];
  alerts: PriceAlertEvent[];
  onSelectItem: (item: CompetitorItem) => void;
  onOpenCaptureNew: () => void;
  onOpenCaptureUpdate: (itemId: string) => void;
  onGoToAlerts: () => void;
}

function MiniSparkline({ prices, targetPrice }: { prices: number[]; targetPrice: number }) {
  if (prices.length < 2) {
    return <span className="font-mono text-xs text-[#94A3B8]">—</span>;
  }
  const width = 84;
  const height = 24;
  const pad = 3;
  const minVal = Math.min(...prices, targetPrice);
  const maxVal = Math.max(...prices, targetPrice);
  const range = Math.max(1, maxVal - minVal);

  const coords = prices.map((val, i) => {
    const x = pad + (i / (prices.length - 1)) * (width - pad * 2);
    const y = height - pad - ((val - minVal) / range) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const isDown = prices[prices.length - 1] < prices[0];
  const stroke = isDown ? '#16A34A' : prices[prices.length - 1] > prices[0] ? '#DC2626' : '#64748B';

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="inline-block">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords.join(' ')}
      />
    </svg>
  );
}

export default function RadarView({
  items,
  alerts,
  onSelectItem,
  onOpenCaptureNew,
  onOpenCaptureUpdate,
  onGoToAlerts,
}: RadarViewProps) {
  const [platformFilter, setPlatformFilter] = useState<'all' | Platform>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ServiceCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'price_asc' | 'price_desc' | 'drop_desc'>(
    'updated'
  );
  const [focusedItemId, setFocusedItemId] = useState<string | null>(items[0]?.id || null);

  const kpis = useMemo(() => {
    const prices = items.map((i) => i.currentPrice).sort((a, b) => a - b);
    const median =
      prices.length === 0
        ? 0
        : prices.length % 2 === 1
          ? prices[Math.floor(prices.length / 2)]
          : Math.round((prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2);

    const inCoreBand = items.filter((i) => i.currentPrice >= 50 && i.currentPrice <= 100).length;
    const coreBandPct = items.length ? Math.round((inCoreBand / items.length) * 100) : 0;
    const unreadAlerts = alerts.filter((a) => !a.read).length;
    const hitTargetCount = items.filter((i) => calcItemPriceStats(i).isAtOrBelowTarget).length;

    return {
      total: items.length,
      median,
      inCoreBand,
      coreBandPct,
      unreadAlerts,
      hitTargetCount,
    };
  }, [items, alerts]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (platformFilter !== 'all' && item.platform !== platformFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.sellerName.toLowerCase().includes(q) &&
        !item.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'price_asc') return a.currentPrice - b.currentPrice;
      if (sortBy === 'price_desc') return b.currentPrice - a.currentPrice;
      if (sortBy === 'drop_desc') {
        return calcItemPriceStats(a).changePercent - calcItemPriceStats(b).changePercent;
      }
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [items, platformFilter, categoryFilter, searchQuery, sortBy]);

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">已监控竞品</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#0F172A]">
              {kpis.total}
            </span>
            <span className="text-xs text-[#64748B]">
              小红书 {items.filter((i) => i.platform === 'xiaohongshu').length} / 闲鱼{' '}
              {items.filter((i) => i.platform === 'xianyu').length}
            </span>
          </div>
        </div>

        <div className="rounded-md border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">当前市场中位价</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#0F172A]">
              {kpis.total ? `¥${kpis.median}` : '—'}
            </span>
            <span className="text-xs text-[#64748B]">远程排错主流基准</span>
          </div>
        </div>

        <div className="rounded-md border border-[#E2E8F0] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">50–100 元主力带占比</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#0F172A]">
              {kpis.coreBandPct}%
            </span>
            <span className="font-mono text-xs tabular-nums text-[#64748B]">
              {kpis.inCoreBand} / {kpis.total} 款商品
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToAlerts}
          className="rounded-md border border-[#E2E8F0] bg-white p-4 text-left transition-colors hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"
        >
          <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
            <span>降价触发提醒</span>
            <BellRing className="h-3.5 w-3.5 text-[#475569]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`font-mono text-2xl font-semibold tabular-nums ${
                kpis.unreadAlerts > 0 ? 'text-[#16A34A]' : 'text-[#0F172A]'
              }`}
            >
              {kpis.unreadAlerts}
            </span>
            <span className="text-xs text-[#475569]">
              {kpis.hitTargetCount} 款已跌破目标价
            </span>
          </div>
        </button>
      </div>

      {/* Interactive Recharts Historical Price Curve Panel */}
      {filteredItems.length > 0 && (
        <PriceTrendPanel
          items={filteredItems}
          focusedItemId={focusedItemId}
          onChangeFocusedItem={setFocusedItemId}
          onOpenDetail={onSelectItem}
          onOpenCaptureUpdate={onOpenCaptureUpdate}
        />
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Platform segmented control */}
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1">
            {(
              [
                ['all', '全部平台'],
                ['xiaohongshu', '小红书'],
                ['xianyu', '闲鱼'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPlatformFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  platformFilter === key
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Category filter */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ServiceCategory)}
            className="rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] focus:border-[#2563EB] focus:outline-none"
          >
            <option value="all">全部技术赛道</option>
            {SERVICE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          {/* Sort */}
          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as 'updated' | 'price_asc' | 'price_desc' | 'drop_desc')
            }
            className="rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#334155] focus:border-[#2563EB] focus:outline-none"
          >
            <option value="updated">按最近更新排序</option>
            <option value="drop_desc">按累计降幅最大</option>
            <option value="price_asc">按当前报价从低到高</option>
            <option value="price_desc">按当前报价从高到低</option>
          </select>
        </div>

        {/* Search input */}
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索标题、卖家或描述关键词..."
            className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
          />
        </div>
      </div>

      {/* Main High-Density Data Table */}
      {filteredItems.length === 0 ? (
        <div className="rounded-md border border-[#E2E8F0] bg-white px-6 py-16 text-center">
          <TrendingDown className="mx-auto h-7 w-7 text-[#94A3B8]" />
          <h3 className="mt-3 text-sm font-semibold text-[#0F172A]">暂无符合条件的监控商品</h3>
          <p className="mt-1 text-xs text-[#64748B]">
            粘贴小红书笔记或闲鱼商品截图，AI 将自动识别报价、套餐阶梯并开始追踪降价波动。
          </p>
          <button
            type="button"
            onClick={onOpenCaptureNew}
            className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
          >
            <Plus className="h-3.5 w-3.5" />
            立即收录竞品
          </button>
        </div>
      ) : (
        <div className="overflow-hidden rounded-md border border-[#E2E8F0] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="px-4 py-3">商品与来源</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">当前报价</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">累计波动</th>
                  <th className="px-4 py-3 text-center whitespace-nowrap">价格走势</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">目标提醒价</th>
                  <th className="px-4 py-3 whitespace-nowrap">预警状态</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filteredItems.map((item) => {
                  const stats = calcItemPriceStats(item);
                  const prices = item.priceHistory.map((p) => p.price);

                  const isChartFocused =
                    focusedItemId === item.id || (!focusedItemId && filteredItems[0]?.id === item.id);

                  return (
                    <tr
                      key={item.id}
                      onClick={() => {
                        setFocusedItemId(item.id);
                        onSelectItem(item);
                      }}
                      className={`cursor-pointer transition-colors hover:bg-[#F8FAFC] ${
                        isChartFocused ? 'bg-[#F8FAFC]' : ''
                      }`}
                    >
                      <td className="max-w-md px-4 py-3.5">
                        <div className="truncate font-medium text-[#0F172A]">{item.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
                          <span className="font-medium text-[#334155]">
                            {platformLabel(item.platform)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{item.sellerName}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            更新于 {formatDateShort(item.updatedAt)}
                          </span>
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-[#0F172A] whitespace-nowrap">
                        ¥{item.currentPrice}
                        {item.serviceTiers.length > 1 && (
                          <div className="font-sans text-[11px] font-normal text-[#64748B]">
                            共 {item.serviceTiers.length} 档套餐
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3.5 text-right font-mono text-xs font-medium tabular-nums whitespace-nowrap">
                        {stats.changeAmount < 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[#16A34A]">
                            <ArrowDownRight className="h-3.5 w-3.5" />
                            {stats.changePercent}%
                          </span>
                        ) : stats.changeAmount > 0 ? (
                          <span className="inline-flex items-center gap-0.5 text-[#DC2626]">
                            <ArrowUpRight className="h-3.5 w-3.5" />+{stats.changePercent}%
                          </span>
                        ) : (
                          <span className="text-[#64748B]">0.0%</span>
                        )}
                        <div className="text-[11px] font-normal text-[#94A3B8]">
                          低 ¥{stats.min} / 高 ¥{stats.max}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 text-center whitespace-nowrap">
                        <MiniSparkline
                          prices={prices}
                          targetPrice={item.alertConfig.targetPrice}
                        />
                      </td>

                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-[#334155] whitespace-nowrap">
                        ¥{item.alertConfig.targetPrice}
                      </td>

                      <td className="px-4 py-3.5 text-xs whitespace-nowrap">
                        {!item.alertConfig.enabled ? (
                          <span className="text-[#94A3B8]">已暂停</span>
                        ) : stats.isAtOrBelowTarget ? (
                          <span className="font-semibold text-[#16A34A]">已达降价线</span>
                        ) : stats.distanceToTarget <= 10 ? (
                          <span className="font-medium text-[#D97706]">接近目标价</span>
                        ) : (
                          <span className="text-[#475569]">监控中</span>
                        )}
                      </td>

                      <td
                        className="px-4 py-3.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-3 text-xs">
                          <button
                            type="button"
                            onClick={() => setFocusedItemId(item.id)}
                            className={`font-medium whitespace-nowrap ${
                              isChartFocused
                                ? 'text-[#0F172A] underline underline-offset-4'
                                : 'text-[#64748B] hover:text-[#0F172A]'
                            }`}
                          >
                            看曲线
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenCaptureUpdate(item.id)}
                            className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            更新报价
                          </button>
                          <button
                            type="button"
                            onClick={() => onSelectItem(item)}
                            className="font-medium text-[#334155] hover:text-[#0F172A] whitespace-nowrap"
                          >
                            详情与文案
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
