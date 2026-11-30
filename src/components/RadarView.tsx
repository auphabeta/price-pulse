import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellRing,
  LayoutGrid,
  List,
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
import ItemTrendSparkline from './ItemTrendSparkline';

interface RadarViewProps {
  items: CompetitorItem[];
  alerts: PriceAlertEvent[];
  onSelectItem: (item: CompetitorItem) => void;
  onOpenCaptureNew: () => void;
  onOpenCaptureUpdate: (itemId: string) => void;
  onGoToAlerts: () => void;
}

function CompareSwitch({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onChange();
      }}
      className="inline-flex items-center gap-2 text-xs font-medium whitespace-nowrap shrink-0 text-[#334155] hover:text-[#0F172A] disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span
        className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
          checked ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
        }`}
      >
        <span
          className={`inline-block h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-3.5' : 'translate-x-0.5'
          }`}
        />
      </span>
      <span className={checked ? 'text-[#2563EB]' : ''}>显示对比</span>
    </button>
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
  const [onlyDropping, setOnlyDropping] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'updated' | 'price_asc' | 'price_desc' | 'drop_desc'>(
    'updated'
  );
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [focusedItemId, setFocusedItemId] = useState<string | null>(items[0]?.id || null);
  const [comparedIds, setComparedIds] = useState<string[]>([]);

  // Prune deleted items from comparedIds
  useEffect(() => {
    const validIds = new Set(items.map((i) => i.id));
    setComparedIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [items]);

  const toggleCompareItem = (itemId: string) => {
    setComparedIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const getComparisonPeers = (item: CompetitorItem) => {
    const sameCategory = items.filter(
      (p) => p.id !== item.id && p.category === item.category
    );
    const otherToggled = items.filter(
      (p) =>
        p.id !== item.id &&
        comparedIds.includes(p.id) &&
        !sameCategory.some((sc) => sc.id === p.id)
    );
    const combined = [...sameCategory, ...otherToggled];

    if (combined.length > 0) {
      const peers = combined.slice(0, 4);
      const label =
        sameCategory.length > 0 && otherToggled.length > 0
          ? `同赛道「${item.category}」及已选竞品对比（+${peers.length} 款）`
          : sameCategory.length > 0
            ? `同赛道「${item.category}」竞品走势对比（+${peers.length} 款）`
            : `已选竞品叠加对比（+${peers.length} 款）`;
      return { peers, label };
    }

    const nearest = items
      .filter((p) => p.id !== item.id)
      .sort(
        (a, b) =>
          Math.abs(a.currentPrice - item.currentPrice) -
          Math.abs(b.currentPrice - item.currentPrice)
      )
      .slice(0, 3);

    return {
      peers: nearest,
      label:
        nearest.length > 0
          ? `「${item.category}」暂仅 1 款，已叠加 ${nearest.length} 款相近价位竞品参考`
          : '',
    };
  };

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
    const droppingCount = items.filter((i) => calcItemPriceStats(i).changeAmount < 0).length;

    return {
      total: items.length,
      median,
      inCoreBand,
      coreBandPct,
      unreadAlerts,
      hitTargetCount,
      droppingCount,
    };
  }, [items, alerts]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((item) => {
      if (platformFilter !== 'all' && item.platform !== platformFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (onlyDropping && calcItemPriceStats(item).changeAmount >= 0) return false;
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
  }, [items, platformFilter, categoryFilter, onlyDropping, searchQuery, sortBy]);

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
          allItems={items}
          focusedItemId={focusedItemId}
          comparedIds={comparedIds}
          onChangeFocusedItem={setFocusedItemId}
          onClearCompared={() => setComparedIds([])}
          onOpenDetail={onSelectItem}
          onOpenCaptureUpdate={onOpenCaptureUpdate}
        />
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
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

          {/* Dropping-only filter toggle */}
          <button
            type="button"
            onClick={() => setOnlyDropping((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              onlyDropping
                ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D]'
                : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]'
            }`}
          >
            <TrendingDown className="h-3.5 w-3.5" />
            仅看降价
            <span className="font-mono tabular-nums">({kpis.droppingCount})</span>
          </button>

          {/* Active compare quick clear */}
          {comparedIds.length > 0 && (
            <button
              type="button"
              onClick={() => setComparedIds([])}
              className="rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap shrink-0 transition-colors"
            >
              已对比 <span className="font-mono tabular-nums">{comparedIds.length}</span> 款 · 清空
            </button>
          )}
        </div>

        <div className="flex w-full flex-wrap items-center gap-2.5 sm:w-auto">
          {/* Search input */}
          <div className="relative flex-1 sm:w-56 sm:flex-none">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索标题、卖家或关键词..."
              className="w-full rounded-md border border-[#CBD5E1] bg-white py-2 pl-8 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          {/* View mode switcher */}
          <div
            className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1 shrink-0"
            role="group"
            aria-label="切换展示模式"
          >
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'cards'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              趋势卡片
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                viewMode === 'table'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              紧凑列表
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: Empty / Trend Cards Grid / Compact Table */}
      {filteredItems.length === 0 ? (
        <div className="rounded-md border border-[#E2E8F0] bg-white px-6 py-16 text-center">
          <TrendingDown className="mx-auto h-7 w-7 text-[#94A3B8]" />
          <h3 className="mt-3 text-sm font-semibold text-[#0F172A]">暂无符合条件的监控商品</h3>
          <p className="mt-1 text-xs text-[#64748B]">
            {onlyDropping
              ? '当前筛选条件下暂无呈降价趋势的商品，可关闭「仅看降价」查看全部竞品。'
              : '粘贴小红书笔记或闲鱼商品截图，AI 将自动识别报价、套餐阶梯并开始追踪降价波动。'}
          </p>
          <div className="mt-4 flex items-center justify-center gap-3">
            {onlyDropping && (
              <button
                type="button"
                onClick={() => setOnlyDropping(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
              >
                查看全部竞品
              </button>
            )}
            <button
              type="button"
              onClick={onOpenCaptureNew}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
            >
              <Plus className="h-3.5 w-3.5" />
              立即收录竞品
            </button>
          </div>
        </div>
      ) : viewMode === 'cards' ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredItems.map((item) => {
            const stats = calcItemPriceStats(item);
            const isCompared = comparedIds.includes(item.id);
            const isChartFocused =
              focusedItemId === item.id || (!focusedItemId && filteredItems[0]?.id === item.id);
            const trendLabel =
              stats.changeAmount < 0
                ? '降价趋势'
                : stats.changeAmount > 0
                  ? '涨价趋势'
                  : '价格平稳';

            const peerBundle = isCompared ? getComparisonPeers(item) : { peers: [], label: '' };

            return (
              <article
                key={item.id}
                onClick={() => {
                  setFocusedItemId(item.id);
                  onSelectItem(item);
                }}
                className={`flex cursor-pointer flex-col justify-between rounded-md border bg-white p-4 transition-colors ${
                  isCompared
                    ? 'border-[#2563EB]'
                    : isChartFocused
                      ? 'border-[#0F172A]'
                      : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                }`}
              >
                {/* Top Header: Title + Unboxed Metadata */}
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#0F172A]">
                      {item.title}
                    </h3>
                    <span
                      className={`shrink-0 text-xs font-medium whitespace-nowrap ${
                        !item.alertConfig.enabled
                          ? 'text-[#94A3B8]'
                          : stats.isAtOrBelowTarget
                            ? 'text-[#16A34A]'
                            : stats.distanceToTarget <= 10
                              ? 'text-[#D97706]'
                              : 'text-[#64748B]'
                      }`}
                    >
                      {!item.alertConfig.enabled
                        ? '提醒已暂停'
                        : stats.isAtOrBelowTarget
                          ? '已达降价线'
                          : stats.distanceToTarget <= 10
                            ? '接近目标价'
                            : '监控中'}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
                    <span className="font-medium text-[#334155]">
                      {platformLabel(item.platform)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="max-w-[120px] truncate">{item.sellerName}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {item.priceHistory.length} 次记录
                    </span>
                    {item.salesSignal && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#475569]">{item.salesSignal}</span>
                      </>
                    )}
                  </div>

                  {/* Numeric Summary Strip */}
                  <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-[#F1F5F9] pt-3">
                    <div className="flex items-baseline gap-2.5">
                      <span className="font-mono text-xl font-semibold tabular-nums text-[#0F172A]">
                        ¥{item.currentPrice}
                      </span>
                      <span
                        className={`inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums ${
                          stats.changeAmount < 0
                            ? 'text-[#16A34A]'
                            : stats.changeAmount > 0
                              ? 'text-[#DC2626]'
                              : 'text-[#64748B]'
                        }`}
                      >
                        {stats.changeAmount < 0 ? (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        ) : stats.changeAmount > 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : null}
                        {stats.changeAmount > 0 ? '+' : ''}
                        {stats.changePercent}%
                        <span className="ml-1 font-sans font-normal">{trendLabel}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#64748B]">
                      <span>低 ¥{stats.min}</span>
                      <span aria-hidden="true">/</span>
                      <span>高 ¥{stats.max}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#334155]">
                        目标 ¥{item.alertConfig.targetPrice}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Per-Item Dynamic Recharts Trend Visualization (with optional inline peer comparison overlay) */}
                <div className="mt-3">
                  <ItemTrendSparkline
                    itemId={item.id}
                    itemTitle={item.title}
                    priceHistory={item.priceHistory}
                    currentPrice={item.currentPrice}
                    targetPrice={item.alertConfig.targetPrice}
                    alertEnabled={item.alertConfig.enabled}
                    variant="card"
                    comparePeers={peerBundle.peers}
                    compareScopeLabel={peerBundle.label}
                  />
                </div>

                {/* Footer Actions + "显示对比" Switch */}
                <div
                  className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5 text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <CompareSwitch
                    checked={isCompared}
                    disabled={items.length < 2}
                    onChange={() => toggleCompareItem(item.id)}
                  />
                  <div className="inline-flex items-center gap-3.5">
                    <button
                      type="button"
                      onClick={() => setFocusedItemId(item.id)}
                      className={`font-medium whitespace-nowrap ${
                        isChartFocused
                          ? 'text-[#0F172A] underline underline-offset-4'
                          : 'text-[#64748B] hover:text-[#0F172A]'
                      }`}
                    >
                      大图曲线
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
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="rounded-md border border-[#E2E8F0] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B]">
                  <th className="px-4 py-3">商品与来源</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">当前报价</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">累计波动</th>
                  <th className="px-4 py-3 text-center whitespace-nowrap">动态趋势图</th>
                  <th className="px-4 py-3 text-center whitespace-nowrap">同类对比</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">目标提醒价</th>
                  <th className="px-4 py-3 whitespace-nowrap">预警状态</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filteredItems.map((item) => {
                  const stats = calcItemPriceStats(item);
                  const isCompared = comparedIds.includes(item.id);
                  const peerBundle = isCompared
                    ? getComparisonPeers(item)
                    : { peers: [], label: '' };

                  const isChartFocused =
                    focusedItemId === item.id || (!focusedItemId && filteredItems[0]?.id === item.id);

                  return (
                    <React.Fragment key={item.id}>
                      <tr
                        onClick={() => {
                          setFocusedItemId(item.id);
                          onSelectItem(item);
                        }}
                        className={`cursor-pointer transition-colors hover:bg-[#F8FAFC] ${
                          isCompared
                            ? 'bg-[#EFF6FF]/40'
                            : isChartFocused
                              ? 'bg-[#F8FAFC]'
                              : ''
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

                        <td className="px-4 py-2 text-center whitespace-nowrap">
                          <ItemTrendSparkline
                            priceHistory={item.priceHistory}
                            currentPrice={item.currentPrice}
                            targetPrice={item.alertConfig.targetPrice}
                            alertEnabled={item.alertConfig.enabled}
                            variant="compact"
                          />
                        </td>

                        <td
                          className="px-4 py-3.5 text-center whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <CompareSwitch
                            checked={isCompared}
                            disabled={items.length < 2}
                            onChange={() => toggleCompareItem(item.id)}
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

                      {/* Expanded inline multi-competitor comparison panel when "显示对比" is ON */}
                      {isCompared && peerBundle.peers.length > 0 && (
                        <tr className="bg-[#F8FAFC]/80">
                          <td colSpan={8} className="px-5 pb-4 pt-1">
                            <ItemTrendSparkline
                              itemId={item.id}
                              itemTitle={item.title}
                              priceHistory={item.priceHistory}
                              currentPrice={item.currentPrice}
                              targetPrice={item.alertConfig.targetPrice}
                              alertEnabled={item.alertConfig.enabled}
                              variant="card"
                              comparePeers={peerBundle.peers}
                              compareScopeLabel={peerBundle.label}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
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
