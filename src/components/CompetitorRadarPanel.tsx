import React, { useEffect, useMemo, useState } from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Radar as RadarIcon,
  Square,
  Target,
} from 'lucide-react';
import type { CompetitorItem } from '../types';
import { platformLabel } from '../lib/api';
import {
  RADAR_DIMENSIONS,
  evaluateCompetitorDimensions,
  evaluateMyPricingStrategy,
  generatePricingStrategyInsights,
  type CompetitorScoreProfile,
  type MyPositioningPreset,
} from '../lib/competitorScoring';

interface CompetitorRadarPanelProps {
  allItems: CompetitorItem[];
  filteredItems: CompetitorItem[];
  selectedIds: string[];
  onToggleSelect: (itemId: string) => void;
  onSendToWorkbench: (itemIds: string[]) => void;
  maxSelectable?: number;
}

const SERIES_COLORS = ['#0F172A', '#2563EB', '#16A34A'];
const MY_STRATEGY_COLOR = '#D97706';

export default function CompetitorRadarPanel({
  allItems,
  filteredItems,
  selectedIds,
  onToggleSelect,
  onSendToWorkbench,
  maxSelectable = 3,
}: CompetitorRadarPanelProps) {
  const [expanded, setExpanded] = useState(true);
  const [showMyOverlay, setShowMyOverlay] = useState(true);
  const [myPreset, setMyPreset] = useState<MyPositioningPreset>('balanced');
  const [myTargetPrice, setMyTargetPrice] = useState<number>(68);
  const [hasEditedPrice, setHasEditedPrice] = useState(false);

  // Compute profiles for every stored item so market percentiles are accurate
  const profilesById = useMemo(() => {
    const map = new Map<string, CompetitorScoreProfile>();
    allItems.forEach((item) => {
      map.set(item.id, evaluateCompetitorDimensions(item, allItems));
    });
    return map;
  }, [allItems]);

  const activeItems = useMemo(() => {
    const picked = selectedIds
      .map((id) => allItems.find((it) => it.id === id))
      .filter((x): x is CompetitorItem => Boolean(x));
    if (picked.length > 0) return picked;
    return filteredItems.slice(0, Math.min(maxSelectable, filteredItems.length));
  }, [allItems, filteredItems, selectedIds, maxSelectable]);

  // Initialize target price close to market median once items load
  useEffect(() => {
    if (hasEditedPrice || allItems.length === 0) return;
    const prices = allItems.map((i) => i.currentPrice).sort((a, b) => a - b);
    const median = prices[Math.floor(prices.length / 2)] || 68;
    setMyTargetPrice(Math.max(45, Math.min(120, Math.round(median * 0.95))));
  }, [allItems, hasEditedPrice]);

  const myProfile = useMemo(
    () => evaluateMyPricingStrategy(myTargetPrice, myPreset, allItems),
    [myTargetPrice, myPreset, allItems]
  );

  const insights = useMemo(
    () => generatePricingStrategyInsights(activeItems, allItems, profilesById, myTargetPrice),
    [activeItems, allItems, profilesById, myTargetPrice]
  );

  const handlePresetChange = (preset: MyPositioningPreset) => {
    setMyPreset(preset);
    setHasEditedPrice(true);
    if (preset === 'entry') {
      setMyTargetPrice(insights.recommendedEntryPrice);
    } else if (preset === 'balanced') {
      setMyTargetPrice(insights.recommendedCorePrice);
    } else {
      setMyTargetPrice(insights.recommendedProPrice);
    }
  };

  // Build Recharts RadarChart data array
  const radarData = useMemo(() => {
    return RADAR_DIMENSIONS.map((dim) => {
      const row: Record<string, string | number> = {
        dimension: dim.label,
        key: dim.key,
        description: dim.description,
        myStrategy: myProfile.scores[dim.key],
      };
      activeItems.forEach((item) => {
        const profile = profilesById.get(item.id);
        row[item.id] = profile ? profile.scores[dim.key] : 50;
      });
      return row;
    });
  }, [activeItems, profilesById, myProfile]);

  if (allItems.length === 0) {
    return (
      <section className="rounded-md border border-[#E2E8F0] bg-white px-5 py-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">
              竞品多维竞争力对比雷达图
            </h3>
            <p className="mt-1 text-xs text-[#64748B]">
              入库至少 1 款竞品后，系统将基于响应速度、排错复杂程度、价格竞争力、交付保障力与套餐阶梯自动生成多维雷达图，辅助优化你的定价策略。
            </p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-md border border-[#E2E8F0] bg-white">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <RadarIcon className="h-4 w-4 shrink-0 text-[#2563EB]" />
            <h3 className="text-sm font-semibold text-[#0F172A]">
              竞品多维竞争力雷达图与定价策略参考
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#64748B]">
            基于库内真实报价分位、套餐档位与文案承诺词实时评估 5 项维度，支持叠加「我的目标定价」模拟卡位
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowMyOverlay((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              showMyOverlay
                ? 'border-[#D97706] bg-[#FFFBEB] text-[#B45309]'
                : 'border-[#CBD5E1] bg-white text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Target className="h-3.5 w-3.5" />
            {showMyOverlay ? '隐藏我的定价叠加' : '叠加我的定价模拟'}
          </button>

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            {expanded ? (
              <>
                收起雷达图
                <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                展开雷达图
                <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {expanded && (
        <>
          {/* Quick Competitor Toggle Strip */}
          <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#475569]">
                参与雷达对比的竞品（点击切换，最多 {maxSelectable} 款）：
              </span>
              <span className="font-mono text-xs tabular-nums text-[#64748B]">
                市场中位价 ¥{insights.marketMedianPrice} · 区间 ¥{insights.marketMinPrice}–¥
                {insights.marketMaxPrice}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap gap-2">
              {filteredItems.map((item) => {
                const idx = selectedIds.indexOf(item.id);
                const isSelected = idx >= 0;
                const disabled = !isSelected && selectedIds.length >= maxSelectable;
                const color = isSelected
                  ? SERIES_COLORS[idx % SERIES_COLORS.length]
                  : undefined;

                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => onToggleSelect(item.id)}
                    className={`inline-flex max-w-[260px] items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      isSelected
                        ? 'border-[#0F172A] bg-white font-medium text-[#0F172A]'
                        : 'border-[#E2E8F0] bg-white/80 text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                    }`}
                  >
                    {isSelected ? (
                      <CheckSquare className="h-3.5 w-3.5 shrink-0" style={{ color }} />
                    ) : (
                      <Square className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                    )}
                    <span className="truncate">
                      {platformLabel(item.platform)} · {item.sellerName}
                    </span>
                    <span className="shrink-0 font-mono font-semibold tabular-nums text-[#0F172A]">
                      ¥{item.currentPrice}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Main 12-Col Split: Left Radar Visualization (7 cols), Right Scoring Matrix & Pricing Strategy (5 cols) */}
          <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Recharts Radar Chart + Legend + Pricing Simulator Controls */}
            <div className="p-5 lg:col-span-7 flex flex-col justify-between">
              {/* Series Legend */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                {activeItems.map((item, idx) => {
                  const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                  const profile = profilesById.get(item.id);
                  return (
                    <div key={item.id} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-xs"
                        style={{ backgroundColor: color }}
                      />
                      <span className="max-w-[160px] truncate font-medium text-[#0F172A]">
                        {item.sellerName}
                      </span>
                      <span className="font-mono tabular-nums text-[#64748B]">
                        ¥{item.currentPrice} · 均分 {profile?.compositeScore ?? 0}
                      </span>
                    </div>
                  );
                })}
                {showMyOverlay && (
                  <div className="inline-flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-xs border border-dashed border-[#D97706] bg-[#FEF3C7]"
                    />
                    <span className="font-medium text-[#B45309]">我的模拟方案</span>
                    <span className="font-mono font-semibold tabular-nums text-[#B45309]">
                      ¥{myTargetPrice}
                    </span>
                  </div>
                )}
              </div>

              {/* Radar Chart Viewport */}
              <div className="my-2 h-[310px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart cx="50%" cy="50%" outerRadius="74%" data={radarData}>
                    <PolarGrid stroke="#CBD5E1" strokeDasharray="3 3" />
                    <PolarAngleAxis
                      dataKey="dimension"
                      tick={{ fontSize: 12, fill: '#334155', fontWeight: 500 }}
                    />
                    <PolarRadiusAxis
                      angle={90}
                      domain={[0, 100]}
                      tickCount={5}
                      tick={{ fontSize: 10, fill: '#94A3B8' }}
                      axisLine={false}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const row = payload[0]?.payload as {
                          dimension: string;
                          key: keyof CompetitorScoreProfile['scores'];
                          description: string;
                        };
                        return (
                          <div className="max-w-xs rounded-md border border-[#E2E8F0] bg-white px-3 py-2.5 text-xs shadow-sm">
                            <div className="font-semibold text-[#0F172A]">{row.dimension}</div>
                            <div className="mt-0.5 text-[11px] text-[#64748B]">
                              {row.description}
                            </div>
                            <div className="mt-2 space-y-1.5 border-t border-[#E2E8F0] pt-2">
                              {payload.map((entry) => {
                                const isMine = entry.dataKey === 'myStrategy';
                                const item = isMine
                                  ? null
                                  : activeItems.find((it) => it.id === entry.dataKey);
                                const profile = item ? profilesById.get(item.id) : null;
                                return (
                                  <div key={String(entry.dataKey)} className="space-y-0.5">
                                    <div className="flex items-center justify-between gap-4">
                                      <span className="inline-flex items-center gap-1.5 text-[#334155]">
                                        <span
                                          className="h-2 w-2 shrink-0 rounded-xs"
                                          style={{ backgroundColor: entry.color }}
                                        />
                                        <span className="max-w-[160px] truncate">
                                          {isMine
                                            ? `我的方案 (¥${myTargetPrice})`
                                            : `${item?.sellerName} (¥${item?.currentPrice})`}
                                        </span>
                                      </span>
                                      <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                                        {entry.value} 分
                                      </span>
                                    </div>
                                    {profile && (
                                      <div className="pl-3.5 text-[11px] text-[#64748B]">
                                        {profile.signals[row.key]}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      }}
                    />

                    {activeItems.map((item, idx) => {
                      const color = SERIES_COLORS[idx % SERIES_COLORS.length];
                      return (
                        <Radar
                          key={item.id}
                          name={item.sellerName}
                          dataKey={item.id}
                          stroke={color}
                          strokeWidth={2}
                          fill={color}
                          fillOpacity={0.11}
                          dot={{ r: 3, fill: color, strokeWidth: 0 }}
                        />
                      );
                    })}

                    {showMyOverlay && (
                      <Radar
                        name={myProfile.label}
                        dataKey="myStrategy"
                        stroke={MY_STRATEGY_COLOR}
                        strokeWidth={2.25}
                        strokeDasharray="5 3"
                        fill={MY_STRATEGY_COLOR}
                        fillOpacity={0.12}
                        dot={{ r: 3.5, fill: MY_STRATEGY_COLOR, strokeWidth: 0 }}
                      />
                    )}
                  </RadarChart>
                </ResponsiveContainer>
              </div>

              {/* Interactive Pricing Simulator Bar */}
              <div className="border-t border-[#E2E8F0] pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#334155]">我的定价定位模拟：</span>
                    <div className="inline-flex items-center gap-1 rounded-md bg-[#F1F5F9] p-0.5">
                      {(
                        [
                          ['entry', '引流排查'],
                          ['balanced', '主力部署'],
                          ['premium', '复杂加急'],
                        ] as const
                      ).map(([presetKey, label]) => (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => handlePresetChange(presetKey)}
                          className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                            myPreset === presetKey
                              ? 'bg-white text-[#0F172A] shadow-2xs'
                              : 'text-[#64748B] hover:text-[#0F172A]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <label
                      htmlFor="radar-my-price"
                      className="text-xs text-[#64748B] whitespace-nowrap"
                    >
                      模拟报价
                    </label>
                    <input
                      id="radar-my-price"
                      type="range"
                      min={29}
                      max={199}
                      step={1}
                      value={myTargetPrice}
                      onChange={(e) => {
                        setHasEditedPrice(true);
                        setMyTargetPrice(Number(e.target.value));
                      }}
                      className="h-1.5 w-28 cursor-pointer accent-[#0F172A]"
                    />
                    <div className="flex items-center rounded-md border border-[#CBD5E1] bg-white px-2 py-1">
                      <span className="font-mono text-xs text-[#64748B]">¥</span>
                      <input
                        type="number"
                        min={10}
                        max={999}
                        value={myTargetPrice}
                        onChange={(e) => {
                          setHasEditedPrice(true);
                          const val = Number(e.target.value);
                          if (Number.isFinite(val) && val > 0) setMyTargetPrice(val);
                        }}
                        aria-label="我的模拟目标报价"
                        className="w-12 bg-transparent pl-0.5 font-mono text-xs font-semibold tabular-nums text-[#0F172A] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: 5-Dimension Tabular Score Comparison + Actionable Pricing Strategy */}
            <div className="flex flex-col justify-between divide-y divide-[#E2E8F0] lg:col-span-5">
              {/* Tabular Dimension Matrix */}
              <div className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-[#0F172A]">五维评分明细（0–100）</h4>
                  <span className="text-[11px] text-[#64748B]">
                    薄弱空位：{insights.weakestCompetitorDimension.label} ({insights.weakestCompetitorAvg})
                  </span>
                </div>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-left text-[11px] text-[#64748B]">
                        <th className="py-2 pr-2 font-medium">评估维度</th>
                        {activeItems.map((it, idx) => (
                          <th
                            key={it.id}
                            className="px-2 py-2 text-right font-medium"
                            title={it.title}
                          >
                            <span className="inline-flex items-center justify-end gap-1">
                              <span
                                className="h-2 w-2 shrink-0 rounded-xs"
                                style={{
                                  backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length],
                                }}
                              />
                              <span className="max-w-[68px] truncate text-[#334155]">
                                {it.sellerName}
                              </span>
                            </span>
                          </th>
                        ))}
                        {showMyOverlay && (
                          <th className="py-2 pl-2 text-right font-medium text-[#B45309] whitespace-nowrap">
                            我的方案
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {RADAR_DIMENSIONS.map((dim) => {
                        const isWeakest = dim.key === insights.weakestCompetitorDimension.key;
                        return (
                          <tr key={dim.key} className="hover:bg-[#F8FAFC]">
                            <td className="py-2 pr-2 font-medium text-[#334155] whitespace-nowrap">
                              {dim.label}
                              {isWeakest && (
                                <span className="ml-1.5 text-[11px] font-normal text-[#16A34A]">
                                  突破口
                                </span>
                              )}
                            </td>
                            {activeItems.map((it) => {
                              const score = profilesById.get(it.id)?.scores[dim.key] ?? 0;
                              return (
                                <td
                                  key={it.id}
                                  className="px-2 py-2 text-right font-mono tabular-nums text-[#0F172A]"
                                >
                                  {score}
                                </td>
                              );
                            })}
                            {showMyOverlay && (
                              <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums text-[#B45309]">
                                {myProfile.scores[dim.key]}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Pricing Strategy Recommendations */}
              <div className="bg-[#F8FAFC]/60 p-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-[#0F172A]">定价策略优化建议</h4>
                  <span className="font-mono text-[11px] font-medium tabular-nums text-[#475569]">
                    {insights.myPositionLabel}
                  </span>
                </div>

                {/* Recommended 3-Tier Funnel Strip (flat divider strip, no nested cards) */}
                <div className="mt-3 grid grid-cols-3 divide-x divide-[#E2E8F0] border-y border-[#E2E8F0] py-2.5 text-center">
                  <div className="px-2">
                    <div className="text-[11px] text-[#64748B]">引流单次排查</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                      ¥{insights.recommendedEntryPrice}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-[11px] text-[#2563EB]">主力远程部署</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#2563EB]">
                      ¥{insights.recommendedCorePrice}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="text-[11px] text-[#64748B]">复杂排错调优</div>
                    <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                      ¥{insights.recommendedProPrice}
                    </div>
                  </div>
                </div>

                <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[#334155]">
                  {insights.actionableAdvice.map((line, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-0.5 font-mono text-[11px] font-semibold text-[#64748B]">
                        0{i + 1}.
                      </span>
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4 flex items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3">
                  <span className="text-[11px] text-[#64748B]">
                    基于当前 {activeItems.length} 款对比竞品实时推算
                  </span>
                  <button
                    type="button"
                    onClick={() => onSendToWorkbench(activeItems.map((i) => i.id))}
                    className="rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] whitespace-nowrap transition-colors"
                  >
                    参考此策略生成上架文案 →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
