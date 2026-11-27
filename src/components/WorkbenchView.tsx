import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  Check,
  Copy,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { CompetitorItem, MyListingDraft, MyServiceTier, Platform } from '../types';
import { api, formatDateTime, platformLabel } from '../lib/api';

interface WorkbenchViewProps {
  items: CompetitorItem[];
  drafts: MyListingDraft[];
  preselectedRefIds: string[];
  onDraftSaved: (draft: MyListingDraft) => void;
  onDraftDeleted: (id: string) => void;
}

const DEFAULT_TIERS: MyServiceTier[] = [
  {
    id: 'tier-1',
    name: '救急单项排错',
    price: 50,
    duration: '约 20–30 分钟',
    scope: '针对单一卡点（Docker起不来、代理不通、FastGPT向量库连不上、Ollama爆显存）远程修复',
    guarantee: '修不好全额退款',
  },
  {
    id: 'tier-2',
    name: '标准远程代部署',
    price: 79,
    duration: '约 40–60 分钟',
    scope: 'FastGPT / Dify / Ollama / AI编程工具完整环境搭建+镜像源/网络理顺+现场跑通验收',
    guarantee: '跑通验收 + 附操作备忘录',
  },
  {
    id: 'tier-3',
    name: '深度联调与调优',
    price: 119,
    duration: '约 60–90 分钟',
    scope: '多组件联动（如本地大模型接入知识库）、显存量化调优、服务器部署与7天同报错复查',
    guarantee: '7天内同报错免费复查',
  },
];

export default function WorkbenchView({
  items,
  drafts,
  preselectedRefIds,
  onDraftSaved,
  onDraftDeleted,
}: WorkbenchViewProps) {
  const [targetPlatform, setTargetPlatform] = useState<Platform>('xianyu');
  const [coreFocus, setCoreFocus] = useState(
    '方向 A：赚“最后一公里排错”的钱 — 解决普通人看懂 AI 教程却装不上的网络报错、Docker 容器起不来、Ollama 显存溢出、FastGPT 向量库连不上、Dify 插件超时与 AI 编程环境报错，收费 50–100 元/次。'
  );
  const [extraEdge, setExtraEdge] = useState(
    'ToDesk/向日葵全程屏幕可见；拍前先免费看报错截图评估；不成功全额退款；附带一份排错备忘录，替你省下问 AI 折腾两小时。'
  );
  const [tiers, setTiers] = useState<MyServiceTier[]>(DEFAULT_TIERS);
  const [referencedIds, setReferencedIds] = useState<string[]>(() =>
    preselectedRefIds.length ? preselectedRefIds : items.slice(0, 3).map((i) => i.id)
  );

  // Active editor draft
  const [editingDraftId, setEditingDraftId] = useState<string>('');
  const [titleOptions, setTitleOptions] = useState<string[]>(
    drafts[0]?.titleOptions || [
      'FastGPT/Dify/Ollama本地部署排错 远程协助解决Docker报错 显存溢出',
    ]
  );
  const [selectedTitle, setSelectedTitle] = useState<string>(
    drafts[0]?.selectedTitle ||
      'FastGPT/Dify/Ollama本地部署排错 远程协助解决Docker报错 显存溢出'
  );
  const [description, setDescription] = useState<string>(drafts[0]?.description || '');
  const [preOrderNotice, setPreOrderNotice] = useState<string>(drafts[0]?.preOrderNotice || '');
  const [autoReplyScript, setAutoReplyScript] = useState<string>(drafts[0]?.autoReplyScript || '');
  const [tags, setTags] = useState<string[]>(drafts[0]?.tags || []);

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedRefIds.length > 0) {
      setReferencedIds(preselectedRefIds);
    }
  }, [preselectedRefIds]);

  // Market price band distribution computed from tracked items + their tiers
  const priceBandData = useMemo(() => {
    const bands = [
      { label: '< ¥50', min: 0, max: 49.99, count: 0, isCore: false },
      { label: '¥50–75', min: 50, max: 75, count: 0, isCore: true },
      { label: '¥76–100', min: 75.01, max: 100, count: 0, isCore: true },
      { label: '¥101–150', min: 100.01, max: 150, count: 0, isCore: false },
      { label: '> ¥150', min: 150.01, max: Infinity, count: 0, isCore: false },
    ];

    const allPrices: number[] = [];
    items.forEach((it) => {
      allPrices.push(it.currentPrice);
      it.serviceTiers.forEach((t) => {
        if (t.price > 0 && t.price !== it.currentPrice) allPrices.push(t.price);
      });
    });

    allPrices.forEach((p) => {
      const b = bands.find((band) => p >= band.min && p <= band.max);
      if (b) b.count += 1;
    });

    const sorted = [...allPrices].sort((a, b) => a - b);
    const median =
      sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
    const min = sorted[0] ?? 0;
    const max = sorted[sorted.length - 1] ?? 0;

    return { bands, totalSamples: allPrices.length, median, min, max };
  }, [items]);

  const toggleRefItem = (id: string) => {
    setReferencedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleGenerateCopy = async () => {
    setError(null);
    setGenerating(true);
    try {
      const { generated } = await api.generateListingAI({
        platform: targetPlatform,
        coreFocus,
        extraEdge,
        tiers,
        referencedItemIds: referencedIds,
      });
      setEditingDraftId('');
      setTitleOptions(generated.titleOptions || []);
      setSelectedTitle(generated.titleOptions?.[0] || '');
      setDescription(generated.description || '');
      setPreOrderNotice(generated.preOrderNotice || '');
      setAutoReplyScript(generated.autoReplyScript || '');
      setTags(generated.tags || []);
    } catch (err) {
      setError((err as Error).message || 'AI 生成上架文案失败');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveDraft = async () => {
    setError(null);
    if (!selectedTitle.trim() || !description.trim()) {
      setError('请先生成或填写商品标题与正文描述再保存草稿');
      return;
    }
    setSaving(true);
    try {
      const { draft } = await api.saveDraft({
        id: editingDraftId,
        platform: targetPlatform,
        titleOptions: titleOptions.length ? titleOptions : [selectedTitle.trim()],
        selectedTitle: selectedTitle.trim(),
        description: description.trim(),
        preOrderNotice: preOrderNotice.trim(),
        autoReplyScript: autoReplyScript.trim(),
        tags,
        tiers,
        referencedItemIds: referencedIds,
      });
      setEditingDraftId(draft.id);
      onDraftSaved(draft);
    } catch (err) {
      setError((err as Error).message || '保存草稿失败');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadDraft = (draft: MyListingDraft) => {
    setEditingDraftId(draft.id);
    setTargetPlatform(draft.platform);
    setTitleOptions(draft.titleOptions);
    setSelectedTitle(draft.selectedTitle);
    setDescription(draft.description);
    setPreOrderNotice(draft.preOrderNotice);
    setAutoReplyScript(draft.autoReplyScript);
    setTags(draft.tags);
    if (draft.tiers?.length) setTiers(draft.tiers);
    if (draft.referencedItemIds?.length) setReferencedIds(draft.referencedItemIds);
  };

  const handleDeleteDraft = async (id: string) => {
    try {
      await api.deleteDraft(id);
      if (editingDraftId === id) setEditingDraftId('');
      onDraftDeleted(id);
    } catch {
      // ignore
    }
  };

  const copyToClipboard = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // fallback ignored
    }
  };

  const buildFullPublishText = () => {
    const tagLine =
      targetPlatform === 'xiaohongshu' && tags.length
        ? `\n\n${tags.map((t) => `#${t}`).join(' ')}`
        : '';
    return `${selectedTitle}\n\n${description}${
      preOrderNotice ? `\n\n【拍前须知】\n${preOrderNotice}` : ''
    }${tagLine}`;
  };

  return (
    <div className="space-y-6">
      {/* Top Split: Market Pricing Band + My 3-Tier SKU Builder */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Market Pricing Distribution */}
        <section className="flex flex-col rounded-md border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">竞品报价带分布参考</h3>
              <p className="mt-0.5 text-xs text-[#64748B]">
                统计全部监控竞品及套餐档位（共 {priceBandData.totalSamples} 个报价点），蓝色为
                50–100 元主力区间
              </p>
            </div>
          </div>

          <div className="mt-4 h-44 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={priceBandData.bands}
                margin={{ top: 8, right: 8, left: -24, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#475569' }}
                  axisLine={{ stroke: '#E2E8F0' }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload;
                    return (
                      <div className="rounded-md border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs shadow-xs">
                        <span className="font-mono font-semibold text-[#0F172A]">{row.label}</span>
                        <span className="ml-2 text-[#475569]">{row.count} 个竞品报价点</span>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="count" radius={[3, 3, 0, 0]} maxBarSize={36}>
                  {priceBandData.bands.map((entry, idx) => (
                    <Cell key={idx} fill={entry.isCore ? '#2563EB' : '#94A3B8'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 grid grid-cols-3 divide-x divide-[#E2E8F0] border-t border-[#E2E8F0] pt-3.5 text-xs">
            <div className="pr-3">
              <div className="text-[#64748B]">市场最低档</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                ¥{priceBandData.min}
              </div>
            </div>
            <div className="px-3">
              <div className="text-[#64748B]">报价中位数</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                ¥{priceBandData.median}
              </div>
            </div>
            <div className="pl-3">
              <div className="text-[#64748B]">市场高阶档</div>
              <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-[#0F172A]">
                ¥{priceBandData.max}
              </div>
            </div>
          </div>
        </section>

        {/* My 3-Tier SKU Pricing Builder */}
        <section className="rounded-md border border-[#E2E8F0] bg-white p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[#0F172A]">
                我的「远程环境部署排错」阶梯报价单
              </h3>
              <p className="mt-0.5 text-xs text-[#64748B]">
                围绕「替人省下折腾两小时」设计引流档、主力成交档与高毛利调优档
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setTiers([
                  ...tiers,
                  {
                    id: `tier-${Date.now()}`,
                    name: '新增服务档',
                    price: 88,
                    duration: '约 45 分钟',
                    scope: '',
                    guarantee: '不成功不收费',
                  },
                ])
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              添加档位
            </button>
          </div>

          <div className="mt-4 divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
            {tiers.map((tier, idx) => (
              <div key={tier.id} className="grid grid-cols-12 items-start gap-2.5 py-3">
                <div className="col-span-4 sm:col-span-3">
                  <input
                    type="text"
                    value={tier.name}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], name: e.target.value };
                      setTiers(next);
                    }}
                    placeholder="档位名"
                    className="w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={tier.duration}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], duration: e.target.value };
                      setTiers(next);
                    }}
                    placeholder="预计耗时"
                    className="mt-1.5 w-full rounded border border-[#E2E8F0] px-2 py-1 text-[11px] text-[#64748B] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
                <div className="col-span-3 sm:col-span-2">
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs text-[#64748B]">
                      ¥
                    </span>
                    <input
                      type="number"
                      min="1"
                      value={tier.price}
                      onChange={(e) => {
                        const next = [...tiers];
                        next[idx] = { ...next[idx], price: Number(e.target.value) };
                        setTiers(next);
                      }}
                      className="w-full rounded border border-[#CBD5E1] py-1.5 pl-5 pr-2 font-mono text-xs font-semibold tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="col-span-4 sm:col-span-6">
                  <input
                    type="text"
                    value={tier.scope}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], scope: e.target.value };
                      setTiers(next);
                    }}
                    placeholder="交付范围与覆盖报错类型"
                    className="w-full rounded border border-[#CBD5E1] px-2 py-1.5 text-xs text-[#334155] focus:border-[#2563EB] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={tier.guarantee}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], guarantee: e.target.value };
                      setTiers(next);
                    }}
                    placeholder="售后与兜底承诺"
                    className="mt-1.5 w-full rounded border border-[#E2E8F0] px-2 py-1 text-[11px] text-[#64748B] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
                <div className="col-span-1 flex justify-end pt-1.5">
                  <button
                    type="button"
                    disabled={tiers.length <= 1}
                    onClick={() => setTiers(tiers.filter((_, i) => i !== idx))}
                    className="text-[#94A3B8] hover:text-[#DC2626] disabled:opacity-30"
                    aria-label="删除档位"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Main Listing Copy Generator & Editor */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Generator Controls */}
        <section className="space-y-4 rounded-md border border-[#E2E8F0] bg-white p-5 lg:col-span-5">
          <div>
            <h3 className="text-sm font-semibold text-[#0F172A]">AI 差异化上架文案生成</h3>
            <p className="mt-0.5 text-xs text-[#64748B]">
              结合你追踪的竞品文案空位与阶梯报价，直接生成适配目标平台的高转化商品页
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#334155]">目标上架平台</label>
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1">
              <button
                type="button"
                onClick={() => setTargetPlatform('xianyu')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  targetPlatform === 'xianyu'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                闲鱼高转化商品页
              </button>
              <button
                type="button"
                onClick={() => setTargetPlatform('xiaohongshu')}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  targetPlatform === 'xiaohongshu'
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                小红书种草笔记 + 商品卡
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#334155]">
              核心定位与解决场景
            </label>
            <textarea
              rows={3}
              value={coreFocus}
              onChange={(e) => setCoreFocus(e.target.value)}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#334155]">
              个人交付优势与防扯皮底线
            </label>
            <textarea
              rows={2}
              value={extraEdge}
              onChange={(e) => setExtraEdge(e.target.value)}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-[#334155]">
                勾选要对标/超越的竞品 ({referencedIds.length})
              </label>
            </div>
            <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5">
              {items.map((it) => (
                <label
                  key={it.id}
                  className="flex cursor-pointer items-start gap-2 text-xs text-[#334155]"
                >
                  <input
                    type="checkbox"
                    checked={referencedIds.includes(it.id)}
                    onChange={() => toggleRefItem(it.id)}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[#0F172A]"
                  />
                  <span className="min-w-0 flex-1 truncate">
                    [{platformLabel(it.platform)} · ¥{it.currentPrice}] {it.title}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerateCopy}
            className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-50"
          >
            {generating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4" />
            )}
            {generating
              ? '正在结合竞品差异点生成上架文案...'
              : `一键生成${platformLabel(targetPlatform)}上架文案`}
          </button>
        </section>

        {/* Right: Editable Output & Copy */}
        <section className="space-y-4 rounded-md border border-[#E2E8F0] bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div className="text-sm font-semibold text-[#0F172A]">
              上架文案编辑器 · {platformLabel(targetPlatform)}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => copyToClipboard('all', buildFullPublishText())}
                className="inline-flex items-center gap-1 rounded-md border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                {copiedKey === 'all' ? (
                  <Check className="h-3.5 w-3.5 text-[#16A34A]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === 'all' ? '已复制全文' : '一键复制上架全文'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1 rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50 whitespace-nowrap"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                存入草稿箱
              </button>
            </div>
          </div>

          {/* Title candidates */}
          {titleOptions.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-[#475569]">备选标题（点击选用）</div>
              <div className="space-y-1.5">
                {titleOptions.map((opt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedTitle(opt)}
                    className={`block w-full rounded-md border px-3 py-2 text-left text-xs transition-colors ${
                      selectedTitle === opt
                        ? 'border-[#0F172A] bg-[#F8FAFC] font-medium text-[#0F172A]'
                        : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]'
                    }`}
                  >
                    {idx + 1}. {opt}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[#475569]">最终商品标题</label>
            <input
              type="text"
              value={selectedTitle}
              onChange={(e) => setSelectedTitle(e.target.value)}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#475569]">商品正文描述</label>
            <textarea
              rows={9}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-md border border-[#CBD5E1] px-3 py-2.5 text-sm leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-[#475569]">拍前须知 / 防扯皮边界</label>
                <button
                  type="button"
                  onClick={() => copyToClipboard('notice', preOrderNotice)}
                  className="text-[11px] text-[#2563EB] hover:underline"
                >
                  {copiedKey === 'notice' ? '已复制' : '复制'}
                </button>
              </div>
              <textarea
                rows={4}
                value={preOrderNotice}
                onChange={(e) => setPreOrderNotice(e.target.value)}
                className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#334155] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-medium text-[#475569]">私信首句自动回复话术</label>
                <button
                  type="button"
                  onClick={() => copyToClipboard('reply', autoReplyScript)}
                  className="text-[11px] text-[#2563EB] hover:underline"
                >
                  {copiedKey === 'reply' ? '已复制' : '复制'}
                </button>
              </div>
              <textarea
                rows={4}
                value={autoReplyScript}
                onChange={(e) => setAutoReplyScript(e.target.value)}
                className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#334155] focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>

          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-3 text-xs text-[#475569]">
              <span className="font-medium text-[#0F172A]">推荐搜索词：</span>
              {tags.map((t, i) => (
                <React.Fragment key={i}>
                  {i > 0 && <span aria-hidden="true">·</span>}
                  <span>#{t}</span>
                </React.Fragment>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Saved Drafts List */}
      <section className="rounded-md border border-[#E2E8F0] bg-white">
        <div className="border-b border-[#E2E8F0] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#0F172A]">
            我的上架草稿箱 ({drafts.length})
          </h3>
        </div>
        {drafts.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-[#64748B]">
            暂无已保存草稿，在上方生成并微调满意后点击「存入草稿箱」。
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {drafts.map((d) => (
              <div
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-[#F8FAFC]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-xs text-[#64748B]">
                    <span className="font-medium text-[#0F172A]">{platformLabel(d.platform)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      保存于 {formatDateTime(d.updatedAt)}
                    </span>
                    {d.tiers?.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          ¥{Math.min(...d.tiers.map((t) => t.price))}–¥
                          {Math.max(...d.tiers.map((t) => t.price))}
                        </span>
                      </>
                    )}
                  </div>
                  <div className="mt-1 truncate text-sm font-medium text-[#0F172A]">
                    {d.selectedTitle}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => handleLoadDraft(d)}
                    className="font-medium text-[#2563EB] hover:underline"
                  >
                    载入编辑
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyToClipboard(
                        `draft-${d.id}`,
                        `${d.selectedTitle}\n\n${d.description}\n\n【拍前须知】\n${d.preOrderNotice}`
                      )
                    }
                    className="font-medium text-[#334155] hover:text-[#0F172A]"
                  >
                    {copiedKey === `draft-${d.id}` ? '已复制' : '复制全文'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteDraft(d.id)}
                    className="text-[#94A3B8] hover:text-[#DC2626]"
                    aria-label="删除草稿"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
