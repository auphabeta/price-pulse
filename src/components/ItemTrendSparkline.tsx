import React, { useId, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Flame } from 'lucide-react';
import type { CompetitorItem, PricePoint } from '../types';
import { calcItemPriceStats, formatDateShort, formatDateTime, platformLabel } from '../lib/api';

interface ItemTrendSparklineProps {
  itemId?: string;
  itemTitle?: string;
  priceHistory: PricePoint[];
  currentPrice: number;
  targetPrice: number;
  alertEnabled: boolean;
  variant?: 'compact' | 'card';
  comparePeers?: CompetitorItem[];
  compareScopeLabel?: string;
}

interface ChartDatum {
  date: string;
  fullDate: string;
  price: number;
  stepDelta: number;
  startDelta: number;
  note: string;
}

const PEER_COLORS = ['#2563EB', '#D97706', '#7C3AED', '#0891B2'];

export default function ItemTrendSparkline({
  itemTitle = '当前商品',
  priceHistory,
  currentPrice,
  targetPrice,
  alertEnabled,
  variant = 'card',
  comparePeers = [],
  compareScopeLabel,
}: ItemTrendSparklineProps) {
  const reactId = useId().replace(/:/g, '');
  const gradientId = `item-trend-grad-${variant}-${reactId}`;
  const [hiddenPeerIds, setHiddenPeerIds] = useState<string[]>([]);

  const { data, trend, stroke, minY, maxY } = useMemo(() => {
    const sorted = [...priceHistory].sort(
      (a, b) => new Date(a.recordedAt).getTime() - new Date(b.recordedAt).getTime()
    );

    const points: ChartDatum[] =
      sorted.length > 0
        ? sorted.map((pt, idx) => ({
            date: formatDateShort(pt.recordedAt),
            fullDate: formatDateTime(pt.recordedAt),
            price: pt.price,
            stepDelta: idx > 0 ? pt.price - sorted[idx - 1].price : 0,
            startDelta: pt.price - sorted[0].price,
            note: pt.note || '',
          }))
        : [
            {
              date: '当前',
              fullDate: '当前报价',
              price: currentPrice,
              stepDelta: 0,
              startDelta: 0,
              note: '',
            },
          ];

    const firstPrice = points[0].price;
    const lastPrice = points[points.length - 1].price;
    const dir: 'down' | 'up' | 'flat' =
      lastPrice < firstPrice ? 'down' : lastPrice > firstPrice ? 'up' : 'flat';

    const color = dir === 'down' ? '#16A34A' : dir === 'up' ? '#DC2626' : '#64748B';

    const values = points.map((p) => p.price);
    if (alertEnabled && targetPrice > 0) {
      values.push(targetPrice);
    }
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const spread = Math.max(rawMax - rawMin, Math.max(rawMax * 0.12, 4));
    const pad = spread * 0.18;

    return {
      data: points,
      trend: dir,
      stroke: color,
      minY: Math.max(0, Math.floor(rawMin - pad)),
      maxY: Math.ceil(rawMax + pad),
    };
  }, [priceHistory, currentPrice, targetPrice, alertEnabled]);

  const activePeers = useMemo(() => comparePeers.slice(0, 4), [comparePeers]);
  const isCompareMode = variant === 'card' && activePeers.length > 0;

  // Build unified chronological dataset when overlaying peer competitors
  const { compareData, compareMinY, compareMaxY, cohortSummary } = useMemo(() => {
    if (!isCompareMode) {
      return {
        compareData: [] as Array<Record<string, string | number>>,
        compareMinY: minY,
        compareMaxY: maxY,
        cohortSummary: { avgPrice: currentPrice, droppingCount: 0, totalCount: 1 },
      };
    }

    const buckets = new Map<string, Record<string, string | number>>();
    const allPrices: number[] = [];

    const addSeries = (key: string, pts: PricePoint[], fallbackPrice: number) => {
      const effectivePts =
        pts.length > 0
          ? pts
          : [{ id: 'fallback', price: fallbackPrice, recordedAt: new Date().toISOString(), source: 'manual' as const }];

      effectivePts.forEach((pt) => {
        const d = new Date(pt.recordedAt);
        const dayKey = Number.isNaN(d.getTime())
          ? '9999-99-99'
          : d.toISOString().slice(0, 10);
        const bucket = buckets.get(dayKey) || {
          dayKey,
          date: formatDateShort(pt.recordedAt),
        };
        bucket[key] = pt.price;
        buckets.set(dayKey, bucket);
        allPrices.push(pt.price);
      });
    };

    addSeries('self', priceHistory, currentPrice);
    activePeers.forEach((peer) => {
      if (!hiddenPeerIds.includes(peer.id)) {
        addSeries(peer.id, peer.priceHistory, peer.currentPrice);
      }
    });

    if (alertEnabled && targetPrice > 0) {
      allPrices.push(targetPrice);
    }

    const rawMin = allPrices.length ? Math.min(...allPrices) : 0;
    const rawMax = allPrices.length ? Math.max(...allPrices) : 100;
    const spread = Math.max(rawMax - rawMin, Math.max(rawMax * 0.12, 6));
    const pad = spread * 0.16;

    const visiblePeers = activePeers.filter((p) => !hiddenPeerIds.includes(p.id));
    const totalCount = 1 + visiblePeers.length;
    const sumCurrent =
      currentPrice + visiblePeers.reduce((acc, p) => acc + p.currentPrice, 0);
    const selfDropping = data.length >= 2 && data[data.length - 1].price < data[0].price ? 1 : 0;
    const peerDropping = visiblePeers.filter((p) => calcItemPriceStats(p).changeAmount < 0).length;

    return {
      compareData: Array.from(buckets.values()).sort((a, b) =>
        String(a.dayKey).localeCompare(String(b.dayKey))
      ),
      compareMinY: Math.max(0, Math.floor(rawMin - pad)),
      compareMaxY: Math.ceil(rawMax + pad),
      cohortSummary: {
        avgPrice: Math.round(sumCurrent / totalCount),
        droppingCount: selfDropping + peerDropping,
        totalCount,
      },
    };
  }, [
    isCompareMode,
    priceHistory,
    currentPrice,
    activePeers,
    hiddenPeerIds,
    alertEnabled,
    targetPrice,
    minY,
    maxY,
    data,
  ]);

  const togglePeerVisibility = (peerId: string) => {
    setHiddenPeerIds((prev) =>
      prev.includes(peerId) ? prev.filter((id) => id !== peerId) : [...prev, peerId]
    );
  };

  if (isCompareMode) {
    return (
      <div className="space-y-2.5" onClick={(e) => e.stopPropagation()}>
        {/* Comparison Market Heat Summary Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#F1F5F9] pt-2.5 text-[11px] text-[#475569]">
          <div className="flex items-center gap-1.5 font-medium text-[#0F172A]">
            <Flame className="h-3.5 w-3.5 text-[#D97706]" />
            <span>{compareScopeLabel || `叠加 ${activePeers.length} 款同类竞品对比`}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums text-[#64748B]">
            <span>对比均价 ¥{cohortSummary.avgPrice}</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                cohortSummary.droppingCount > 0 ? 'font-medium text-[#16A34A]' : ''
              }
            >
              {cohortSummary.droppingCount}/{cohortSummary.totalCount} 款降价中
            </span>
          </div>
        </div>

        {/* Multi-Competitor Overlay Chart */}
        <div className="h-40 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={compareData}
              margin={{ top: 10, right: 8, left: -18, bottom: 0 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={stroke} stopOpacity={0.18} />
                  <stop offset="95%" stopColor={stroke} stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 10, fill: '#64748B' }}
                axisLine={{ stroke: '#E2E8F0' }}
                tickLine={false}
                minTickGap={18}
              />
              <YAxis
                domain={[compareMinY, compareMaxY]}
                tick={{ fontSize: 10, fill: '#64748B' }}
                axisLine={false}
                tickLine={false}
                tickCount={4}
                tickFormatter={(v) => `¥${v}`}
              />
              <Tooltip
                wrapperStyle={{ zIndex: 40, pointerEvents: 'none' }}
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  return (
                    <div className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs shadow-md space-y-1">
                      <div className="font-mono text-[11px] font-medium tabular-nums text-[#64748B]">
                        {label}
                      </div>
                      {payload.map((entry) => {
                        const isSelf = entry.dataKey === 'self';
                        const peer = !isSelf
                          ? activePeers.find((p) => p.id === entry.dataKey)
                          : null;
                        const labelText = isSelf
                          ? `本品 · ${itemTitle}`
                          : peer
                            ? `[${platformLabel(peer.platform)}] ${peer.title}`
                            : String(entry.name || '');

                        return (
                          <div
                            key={String(entry.dataKey)}
                            className="flex items-center justify-between gap-3"
                          >
                            <span
                              className={`max-w-[180px] truncate ${
                                isSelf ? 'font-semibold text-[#0F172A]' : 'text-[#475569]'
                              }`}
                            >
                              <span
                                className="mr-1.5 inline-block h-2 w-2 rounded-full"
                                style={{ backgroundColor: entry.color }}
                              />
                              {labelText}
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
              {alertEnabled && targetPrice > 0 && (
                <ReferenceLine
                  y={targetPrice}
                  stroke="#DC2626"
                  strokeDasharray="3 3"
                  strokeOpacity={0.6}
                  label={{
                    value: `目标 ¥${targetPrice}`,
                    position: 'insideTopRight',
                    fill: '#DC2626',
                    fontSize: 10,
                  }}
                />
              )}
              <Area
                type="monotone"
                dataKey="self"
                name={itemTitle}
                stroke={stroke}
                strokeWidth={2.25}
                fill={`url(#${gradientId})`}
                connectNulls
                isAnimationActive={true}
                animationDuration={450}
                dot={{ r: 2.5, fill: stroke, strokeWidth: 0 }}
                activeDot={{ r: 4.5, fill: stroke, stroke: '#FFFFFF', strokeWidth: 2 }}
              />
              {activePeers.map((peer, idx) => {
                if (hiddenPeerIds.includes(peer.id)) return null;
                const peerColor = PEER_COLORS[idx % PEER_COLORS.length];
                return (
                  <Line
                    key={peer.id}
                    type="monotone"
                    dataKey={peer.id}
                    name={peer.title}
                    stroke={peerColor}
                    strokeWidth={1.6}
                    strokeDasharray="4 2"
                    connectNulls
                    isAnimationActive={true}
                    animationDuration={500}
                    dot={{ r: 2, fill: peerColor, strokeWidth: 0 }}
                    activeDot={{ r: 4, fill: peerColor, stroke: '#FFFFFF', strokeWidth: 1.5 }}
                  />
                );
              })}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Clickable Peer Legend + Market Heat Signals */}
        <div className="space-y-1.5 border-t border-[#F1F5F9] pt-2 text-[11px]">
          {activePeers.map((peer, idx) => {
            const hidden = hiddenPeerIds.includes(peer.id);
            const peerColor = PEER_COLORS[idx % PEER_COLORS.length];
            const peerStats = calcItemPriceStats(peer);

            return (
              <button
                key={peer.id}
                type="button"
                onClick={() => togglePeerVisibility(peer.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-xs px-1 py-0.5 text-left transition-opacity hover:bg-[#F8FAFC] ${
                  hidden ? 'opacity-40 line-through' : 'opacity-100'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: peerColor }}
                  />
                  <span className="shrink-0 font-medium text-[#475569]">
                    {platformLabel(peer.platform)}
                  </span>
                  <span className="truncate text-[#334155]">{peer.title}</span>
                </div>

                <div className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                  {peer.salesSignal && (
                    <span className="hidden max-w-[130px] truncate font-sans text-[10px] text-[#64748B] sm:inline">
                      {peer.salesSignal}
                    </span>
                  )}
                  <span className="font-semibold text-[#0F172A]">¥{peer.currentPrice}</span>
                  <span
                    className={`inline-flex items-center ${
                      peerStats.changeAmount < 0
                        ? 'text-[#16A34A]'
                        : peerStats.changeAmount > 0
                          ? 'text-[#DC2626]'
                          : 'text-[#64748B]'
                    }`}
                  >
                    {peerStats.changeAmount < 0 ? (
                      <ArrowDownRight className="h-3 w-3" />
                    ) : peerStats.changeAmount > 0 ? (
                      <ArrowUpRight className="h-3 w-3" />
                    ) : null}
                    {peerStats.changeAmount > 0 ? '+' : ''}
                    {peerStats.changePercent}%
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  if (data.length < 2) {
    if (variant === 'compact') {
      return (
        <div className="inline-flex h-11 w-[156px] items-center justify-center font-mono text-[11px] tabular-nums text-[#94A3B8]">
          1 次记录 · ¥{data[0].price}
        </div>
      );
    }

    return (
      <div className="flex h-32 w-full flex-col items-center justify-center rounded-sm bg-[#F8FAFC] px-4 text-center">
        <div className="font-mono text-sm font-semibold tabular-nums text-[#334155]">
          首次报价 ¥{data[0].price}
        </div>
        <div className="mt-1 text-[11px] text-[#64748B]">
          仅 1 条历史记录，更新报价后将自动绘制动态趋势曲线
        </div>
      </div>
    );
  }

  if (variant === 'compact') {
    return (
      <div
        className="inline-block h-11 w-[156px] align-middle"
        onClick={(e) => e.stopPropagation()}
      >
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 5, right: 4, left: 4, bottom: 5 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={stroke} stopOpacity={0.22} />
                <stop offset="95%" stopColor={stroke} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <XAxis dataKey="date" hide />
            <YAxis domain={[minY, maxY]} hide />
            {alertEnabled && targetPrice > 0 && (
              <ReferenceLine
                y={targetPrice}
                stroke="#DC2626"
                strokeDasharray="2 2"
                strokeOpacity={0.55}
              />
            )}
            <Tooltip
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ zIndex: 50, pointerEvents: 'none' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const pt = payload[0].payload as ChartDatum;
                return (
                  <div className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-left text-[11px] shadow-md whitespace-nowrap">
                    <div className="flex items-center gap-2 font-mono tabular-nums">
                      <span className="font-semibold text-[#0F172A]">¥{pt.price}</span>
                      {pt.stepDelta !== 0 && (
                        <span
                          className={
                            pt.stepDelta < 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                          }
                        >
                          {pt.stepDelta > 0 ? `+¥${pt.stepDelta}` : `-¥${Math.abs(pt.stepDelta)}`}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[#64748B]">
                      {pt.date}
                    </div>
                  </div>
                );
              }}
            />
            <Area
              type="monotone"
              dataKey="price"
              stroke={stroke}
              strokeWidth={1.75}
              fill={`url(#${gradientId})`}
              isAnimationActive={true}
              animationDuration={450}
              dot={false}
              activeDot={{ r: 3.5, fill: stroke, stroke: '#FFFFFF', strokeWidth: 1.5 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  return (
    <div className="h-32 w-full" onClick={(e) => e.stopPropagation()}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={stroke} stopOpacity={trend === 'down' ? 0.22 : 0.16} />
              <stop offset="95%" stopColor={stroke} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 10, fill: '#64748B' }}
            axisLine={{ stroke: '#E2E8F0' }}
            tickLine={false}
            minTickGap={18}
          />
          <YAxis
            domain={[minY, maxY]}
            tick={{ fontSize: 10, fill: '#64748B' }}
            axisLine={false}
            tickLine={false}
            tickCount={3}
            tickFormatter={(v) => `¥${v}`}
          />
          <Tooltip
            wrapperStyle={{ zIndex: 40, pointerEvents: 'none' }}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const pt = payload[0].payload as ChartDatum;
              return (
                <div className="rounded-md border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs shadow-sm">
                  <div className="flex items-baseline gap-2 font-mono tabular-nums">
                    <span className="text-sm font-semibold text-[#0F172A]">¥{pt.price}</span>
                    {pt.stepDelta !== 0 && (
                      <span
                        className={`text-[11px] font-medium ${
                          pt.stepDelta < 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'
                        }`}
                      >
                        较上次 {pt.stepDelta > 0 ? `+¥${pt.stepDelta}` : `-¥${Math.abs(pt.stepDelta)}`}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#64748B]">
                    {pt.fullDate}
                  </div>
                  {pt.note && (
                    <div className="mt-1 max-w-[200px] truncate text-[11px] text-[#334155]">
                      {pt.note}
                    </div>
                  )}
                </div>
              );
            }}
          />
          {alertEnabled && targetPrice > 0 && (
            <ReferenceLine
              y={targetPrice}
              stroke="#DC2626"
              strokeDasharray="3 3"
              strokeOpacity={0.75}
              label={{
                value: `目标 ¥${targetPrice}`,
                position: 'insideTopRight',
                fill: '#DC2626',
                fontSize: 10,
              }}
            />
          )}
          <Area
            type="monotone"
            dataKey="price"
            stroke={stroke}
            strokeWidth={2}
            fill={`url(#${gradientId})`}
            isAnimationActive={true}
            animationDuration={550}
            dot={{ r: 2.5, fill: stroke, strokeWidth: 0 }}
            activeDot={{ r: 4.5, fill: stroke, stroke: '#FFFFFF', strokeWidth: 2 }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
