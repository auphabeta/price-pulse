import React, { useMemo, useState } from 'react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { Bell, Clock, Radio, TrendingDown } from 'lucide-react';
import type { MonitorHit, MonitorTask, PriceAlertEvent } from '../types';

interface MonitorOverviewCardProps {
  tasks: MonitorTask[];
  hits: MonitorHit[];
  alerts: PriceAlertEvent[];
  webhookReady: boolean;
  playwrightReady: boolean;
  onJumpInbox: () => void;
  onJumpCredentials: () => void;
  onGoToAlerts: () => void;
}

type PieMode = 'operations' | 'frequency';

interface PieDatum {
  name: string;
  value: number;
  color: string;
  unit: string;
  isPlaceholder?: boolean;
}

function isSameLocalDay(iso: string, ref: Date): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === ref.getFullYear() &&
    d.getMonth() === ref.getMonth() &&
    d.getDate() === ref.getDate()
  );
}

export default function MonitorOverviewCard({
  tasks,
  hits,
  alerts,
  webhookReady,
  playwrightReady,
  onJumpInbox,
  onJumpCredentials,
  onGoToAlerts,
}: MonitorOverviewCardProps) {
  const [pieMode, setPieMode] = useState<PieMode>('operations');

  const stats = useMemo(() => {
    const now = new Date();
    const enabledTasks = tasks.filter((t) => t.enabled);
    const enabledTasksCount = enabledTasks.length;
    const pausedTasksCount = tasks.length - enabledTasksCount;

    const todayAlertsCount = alerts.filter((a) => isSameLocalDay(a.triggeredAt, now)).length;
    const todayHitsCount = hits.filter((h) => isSameLocalDay(h.capturedAt, now)).length;
    const recommendedNewCount = hits.filter(
      (h) => h.aiVerdict === 'recommended' && h.status === 'new'
    ).length;
    const linkedOrImportedCount = hits.filter(
      (h) => h.status === 'imported' || h.status === 'price_updated'
    ).length;

    const freqSource = enabledTasks.length > 0 ? enabledTasks : tasks;
    const avgIntervalMinutes =
      freqSource.length > 0
        ? Math.round(
            freqSource.reduce((acc, t) => acc + Math.max(5, t.intervalMinutes || 30), 0) /
              freqSource.length
          )
        : 0;
    const dailyChecksPerTask =
      avgIntervalMinutes > 0 ? Math.max(1, Math.round((24 * 60) / avgIntervalMinutes)) : 0;
    const totalDailyChecks = enabledTasks.reduce(
      (acc, t) => acc + Math.max(1, Math.round((24 * 60) / Math.max(5, t.intervalMinutes || 30))),
      0
    );

    // Frequency distribution buckets
    let freqFast = 0;
    let freqStandard = 0;
    let freqRegular = 0;
    let freqSlow = 0;
    for (const t of freqSource) {
      const m = t.intervalMinutes || 30;
      if (m <= 15) freqFast += 1;
      else if (m <= 30) freqStandard += 1;
      else if (m <= 60) freqRegular += 1;
      else freqSlow += 1;
    }

    const operationsRaw: PieDatum[] = [
      { name: '生效监控任务', value: enabledTasksCount, color: '#2563EB', unit: '个' },
      { name: '今日降价触发', value: todayAlertsCount, color: '#16A34A', unit: '次' },
      { name: '今日捕获商机', value: todayHitsCount, color: '#D97706', unit: '条' },
      { name: '已暂停任务', value: pausedTasksCount, color: '#94A3B8', unit: '个' },
    ];

    const frequencyRaw: PieDatum[] = [
      { name: '高频巡检 (≤15分)', value: freqFast, color: '#0F172A', unit: '个' },
      { name: '标准巡检 (30分)', value: freqStandard, color: '#2563EB', unit: '个' },
      { name: '常规巡检 (60分)', value: freqRegular, color: '#0891B2', unit: '个' },
      { name: '低频巡检 (≥180分)', value: freqSlow, color: '#94A3B8', unit: '个' },
    ];

    return {
      enabledTasksCount,
      pausedTasksCount,
      todayAlertsCount,
      todayHitsCount,
      recommendedNewCount,
      linkedOrImportedCount,
      avgIntervalMinutes,
      dailyChecksPerTask,
      totalDailyChecks,
      operationsRaw,
      frequencyRaw,
    };
  }, [tasks, hits, alerts]);

  const activeRawList = pieMode === 'operations' ? stats.operationsRaw : stats.frequencyRaw;
  const activeTotal = activeRawList.reduce((sum, item) => sum + item.value, 0);

  const chartData: PieDatum[] = useMemo(() => {
    const nonZero = activeRawList.filter((d) => d.value > 0);
    if (nonZero.length === 0) {
      return [
        {
          name: '暂无运行数据',
          value: 1,
          color: '#E2E8F0',
          unit: '',
          isPlaceholder: true,
        },
      ];
    }
    return nonZero;
  }, [activeRawList]);

  return (
    <section className="rounded-md border border-[#E2E8F0] bg-white">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">监控概况卡片</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            实时汇总当前生效的盯盘任务、今日已触发降价次数与平均巡检频率
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <div className="inline-flex overflow-hidden rounded-md border border-[#CBD5E1]">
            <button
              type="button"
              onClick={() => setPieMode('operations')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                pieMode === 'operations'
                  ? 'bg-[#0F172A] text-white'
                  : 'bg-white text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              运营构成
            </button>
            <button
              type="button"
              onClick={() => setPieMode('frequency')}
              className={`px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                pieMode === 'frequency'
                  ? 'bg-[#0F172A] text-white'
                  : 'bg-white text-[#475569] hover:bg-[#F8FAFC]'
              }`}
            >
              频率分布
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Grid: Recharts Donut Pie + 3 Macro KPIs + Legend */}
      <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left: Recharts Pie Chart */}
        <div className="flex flex-col items-center justify-center px-5 py-4 lg:col-span-4">
          <div className="relative h-[188px] w-full max-w-[230px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="value"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={54}
                  outerRadius={80}
                  paddingAngle={chartData.length > 1 ? 2 : 0}
                  stroke="none"
                  isAnimationActive={false}
                >
                  {chartData.map((entry, idx) => (
                    <Cell key={`${entry.name}-${idx}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const datum = payload[0].payload as PieDatum;
                    if (datum.isPlaceholder) {
                      return (
                        <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs text-[#64748B] shadow-sm">
                          创建或启用监控任务后将在此展示占比分布
                        </div>
                      );
                    }
                    const pct =
                      activeTotal > 0 ? ((datum.value / activeTotal) * 100).toFixed(1) : '0.0';
                    return (
                      <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-2 text-xs shadow-sm">
                        <div className="flex items-center gap-1.5 font-medium text-[#0F172A]">
                          <span
                            className="inline-block h-2 w-2 rounded-[2px]"
                            style={{ backgroundColor: datum.color }}
                          />
                          <span>{datum.name}</span>
                        </div>
                        <div className="mt-1 font-mono tabular-nums text-[#334155]">
                          {datum.value} {datum.unit} · 占比 {pct}%
                        </div>
                      </div>
                    );
                  }}
                />
              </PieChart>
            </ResponsiveContainer>

            {/* Donut Center Readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              {pieMode === 'operations' ? (
                <>
                  <span className="font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                    {stats.enabledTasksCount}
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#64748B]">生效任务</span>
                </>
              ) : (
                <>
                  <span className="font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                    {stats.avgIntervalMinutes > 0 ? `${stats.avgIntervalMinutes}m` : '--'}
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#64748B]">平均周期</span>
                </>
              )}
            </div>
          </div>
          <div className="text-[11px] text-[#64748B]">
            {pieMode === 'operations'
              ? '生效任务 · 今日降价 · 商机捕获占比'
              : '按巡检间隔统计任务频率分布'}
          </div>
        </div>

        {/* Right: 3 Key Operational Metrics + Legend + Operational Strip */}
        <div className="flex flex-col justify-between lg:col-span-8">
          {/* 3 Macro Metrics */}
          <div className="grid grid-cols-1 divide-y divide-[#E2E8F0] border-b border-[#E2E8F0] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {/* Metric 1: Active Tasks */}
            <div className="px-5 py-4">
              <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
                <Radio className="h-3.5 w-3.5 text-[#2563EB]" />
                <span>生效监控任务总数</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                  {stats.enabledTasksCount}
                </span>
                <span className="font-mono text-xs tabular-nums text-[#64748B]">
                  / {tasks.length} 个总任务
                </span>
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                已暂停 <span className="font-mono tabular-nums">{stats.pausedTasksCount}</span> 个 ·
                自动追价/入库{' '}
                <span className="font-mono tabular-nums">{stats.linkedOrImportedCount}</span> 条
              </div>
            </div>

            {/* Metric 2: Today Triggered Price Drops */}
            <div className="px-5 py-4">
              <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
                <TrendingDown className="h-3.5 w-3.5 text-[#16A34A]" />
                <span>今日已触发降价次数</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span
                  className={`font-mono text-2xl font-bold tabular-nums ${
                    stats.todayAlertsCount > 0 ? 'text-[#16A34A]' : 'text-[#0F172A]'
                  }`}
                >
                  {stats.todayAlertsCount}
                </span>
                <span className="text-xs text-[#64748B]">次</span>
              </div>
              <div className="mt-1 flex items-center gap-2 text-[11px] text-[#64748B]">
                <span>
                  累计预警 <span className="font-mono tabular-nums">{alerts.length}</span> 次
                </span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onGoToAlerts}
                  className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                >
                  查看降价中心
                </button>
              </div>
            </div>

            {/* Metric 3: Average Monitoring Frequency */}
            <div className="px-5 py-4">
              <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
                <Clock className="h-3.5 w-3.5 text-[#0F172A]" />
                <span>平均监控频率</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="font-mono text-2xl font-bold tabular-nums text-[#0F172A]">
                  {stats.avgIntervalMinutes > 0 ? `${stats.avgIntervalMinutes}` : '--'}
                </span>
                <span className="text-xs text-[#64748B]">
                  {stats.avgIntervalMinutes > 0 ? '分钟 / 次' : '尚未设置'}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                {stats.avgIntervalMinutes > 0 ? (
                  <>
                    单任务日均{' '}
                    <span className="font-mono tabular-nums">{stats.dailyChecksPerTask}</span> 次 ·
                    总巡检{' '}
                    <span className="font-mono tabular-nums">{stats.totalDailyChecks}</span> 次/日
                  </>
                ) : (
                  '新建任务后自动计算巡检密度'
                )}
              </div>
            </div>
          </div>

          {/* Slice Breakdown Legend */}
          <div className="grid grid-cols-2 gap-x-6 gap-y-2.5 px-5 py-3.5 sm:grid-cols-4">
            {activeRawList.map((item) => {
              const pct = activeTotal > 0 ? Math.round((item.value / activeTotal) * 100) : 0;
              return (
                <div key={item.name} className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="truncate">{item.name}</span>
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {item.value}
                      <span className="ml-0.5 text-[11px] font-normal text-[#64748B]">
                        {item.unit}
                      </span>
                    </span>
                    <span className="text-[11px] text-[#94A3B8]">{pct}%</span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Bottom Operational Status Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#475569]">
              <button
                type="button"
                onClick={onJumpInbox}
                className="font-medium text-[#0F172A] hover:text-[#2563EB] whitespace-nowrap"
              >
                待审 AI 推荐{' '}
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    stats.recommendedNewCount > 0 ? 'text-[#16A34A]' : 'text-[#0F172A]'
                  }`}
                >
                  {stats.recommendedNewCount}
                </span>{' '}
                条 →
              </button>
              <span className="text-[#CBD5E1]" aria-hidden="true">
                ·
              </span>
              <span>
                采集通道：
                <strong className="font-medium text-[#0F172A]">
                  {webhookReady ? 'Webhook 已就绪' : '未生成令牌'}
                </strong>
                {playwrightReady ? ' / Playwright 就绪' : ' / 油猴与本地代理可用'}
              </span>
            </div>

            <div className="flex items-center gap-3 text-xs shrink-0">
              <button
                type="button"
                onClick={onJumpCredentials}
                className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
              >
                采集脚本与凭据
              </button>
              <span className="text-[#CBD5E1]" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                onClick={onGoToAlerts}
                className="inline-flex items-center gap-1 font-medium text-[#2563EB] hover:underline whitespace-nowrap"
              >
                <Bell className="h-3 w-3" />
                配置外部推送
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
