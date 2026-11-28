import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ImagePlus,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CompetitorItem,
  CopyBreakdown,
  Platform,
  PriceAlertEvent,
  ServiceCategory,
  ServiceTier,
} from '../types';
import { api, platformLabel, SERVICE_CATEGORIES } from '../lib/api';
import { compressScreenshotFile } from '../lib/imageCompress';
import BatchCapturePanel, { type BatchCapturePanelHandle } from './BatchCapturePanel';

interface CaptureModalProps {
  open: boolean;
  items: CompetitorItem[];
  defaultTargetItemId?: string | null;
  activeAiLabel?: string;
  onOpenAiConfig?: () => void;
  onClose: () => void;
  onItemCreated: (item: CompetitorItem, triggeredAlert: PriceAlertEvent | null) => void;
  onBatchItemsCreated?: (items: CompetitorItem[], triggeredAlerts: PriceAlertEvent[]) => void;
  onPriceUpdated: (item: CompetitorItem, triggeredAlert: PriceAlertEvent | null) => void;
}

export default function CaptureModal({
  open,
  items,
  defaultTargetItemId,
  activeAiLabel,
  onOpenAiConfig,
  onClose,
  onItemCreated,
  onBatchItemsCreated,
  onPriceUpdated,
}: CaptureModalProps) {
  const [mode, setMode] = useState<'new' | 'batch' | 'update'>('new');
  const [targetItemId, setTargetItemId] = useState<string>('');
  const [step, setStep] = useState<'input' | 'review'>('input');
  const batchPanelRef = useRef<BatchCapturePanelHandle>(null);

  // Step 1: Raw multimodal capture inputs
  const [rawText, setRawText] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageMimeType, setImageMimeType] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parsedEngine, setParsedEngine] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Step 2: Structured fields
  const [platform, setPlatform] = useState<Platform>('xianyu');
  const [category, setCategory] = useState<ServiceCategory>('FastGPT');
  const [title, setTitle] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [currentPrice, setCurrentPrice] = useState('68');
  const [salesSignal, setSalesSignal] = useState('');
  const [targetPrice, setTargetPrice] = useState('58');
  const [dropPercentThreshold, setDropPercentThreshold] = useState('15');
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [description, setDescription] = useState('');
  const [serviceTiers, setServiceTiers] = useState<ServiceTier[]>([]);
  const [copyBreakdown, setCopyBreakdown] = useState<Omit<CopyBreakdown, 'analyzedAt'> | undefined>(
    undefined
  );
  const [priceNote, setPriceNote] = useState('');
  const [sourceTag, setSourceTag] = useState<'ai_capture' | 'manual'>('manual');
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      if (defaultTargetItemId) {
        setMode('update');
        setTargetItemId(defaultTargetItemId);
      } else {
        setMode('new');
        setTargetItemId(items[0]?.id || '');
      }
      setStep('input');
    }
  }, [open, defaultTargetItemId, items]);

  const handleImageFile = async (file: File) => {
    try {
      const compressed = await compressScreenshotFile(file);
      setImagePreview(compressed.preview);
      setImageBase64(compressed.base64);
      setImageMimeType(compressed.mimeType);
      setError(null);
    } catch (err) {
      setError((err as Error).message || '请上传 PNG、JPG 或 WEBP 格式的商品截图');
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const clipboardItems = e.clipboardData?.items;
    if (!clipboardItems) return;
    const pastedFiles: File[] = [];
    for (let i = 0; i < clipboardItems.length; i += 1) {
      const item = clipboardItems[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) pastedFiles.push(file);
      }
    }
    if (pastedFiles.length === 0) return;

    e.preventDefault();
    if (mode === 'batch') {
      void batchPanelRef.current?.addFiles(pastedFiles);
    } else if (pastedFiles.length > 1) {
      setMode('batch');
      setTimeout(() => {
        void batchPanelRef.current?.addFiles(pastedFiles);
      }, 0);
    } else {
      void handleImageFile(pastedFiles[0]);
    }
  };

  const handleParseAI = async () => {
    if (!rawText.trim() && !imageBase64) {
      setError('请粘贴小红书/闲鱼商品文字，或粘贴/上传一张商品截图');
      return;
    }
    setError(null);
    setParsing(true);
    try {
      const { parsed, engine } = await api.parseListingAI({
        rawText: rawText.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
        imageBase64: imageBase64 || undefined,
        imageMimeType: imageMimeType || undefined,
      });

      setPlatform(parsed.platform);
      setCategory(parsed.category);
      setTitle(parsed.title || '');
      setSellerName(parsed.sellerName || '');
      setCurrentPrice(String(parsed.currentPrice));
      setTargetPrice(String(Math.max(10, Math.round(parsed.currentPrice * 0.85))));
      setSalesSignal(parsed.salesSignal || '');
      setDescription(parsed.description || '');
      setServiceTiers(parsed.serviceTiers || []);
      setCopyBreakdown(parsed.copyBreakdown);
      setSourceTag('ai_capture');
      setParsedEngine(engine || activeAiLabel || null);
      setPriceNote('AI 图文解析更新');
      setStep('review');
    } catch (err) {
      setError((err as Error).message || 'AI 解析失败，请检查内容或重试');
    } finally {
      setParsing(false);
    }
  };

  const handleSkipToManual = () => {
    setError(null);
    setSourceTag('manual');
    if (mode === 'update' && targetItemId) {
      const existing = items.find((i) => i.id === targetItemId);
      if (existing) {
        setCurrentPrice(String(existing.currentPrice));
        setPriceNote('');
      }
    }
    setStep('review');
  };

  const handleResetAndClose = () => {
    setRawText('');
    setSourceUrl('');
    setImagePreview(null);
    setImageBase64(null);
    setImageMimeType(null);
    setTitle('');
    setSellerName('');
    setDescription('');
    setServiceTiers([]);
    setCopyBreakdown(undefined);
    setPriceNote('');
    setParsedEngine(null);
    setError(null);
    setStep('input');
    batchPanelRef.current?.reset();
    onClose();
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const numPrice = Number(currentPrice);
    if (!Number.isFinite(numPrice) || numPrice <= 0) {
      setError('请输入有效的正数价格');
      return;
    }

    setSaving(true);
    try {
      if (mode === 'update') {
        if (!targetItemId) {
          setError('请选择要更新报价的已有商品');
          setSaving(false);
          return;
        }
        const res = await api.recordPrice(targetItemId, {
          price: numPrice,
          note: priceNote.trim() || (sourceTag === 'ai_capture' ? 'AI 截图解析更新' : '手动打卡更新'),
          source: sourceTag,
        });
        onPriceUpdated(res.item, res.triggeredAlert);
        handleResetAndClose();
      } else {
        if (!title.trim()) {
          setError('请填写商品标题');
          setSaving(false);
          return;
        }
        const numTarget = Number(targetPrice);
        const numDrop = Number(dropPercentThreshold);
        const res = await api.createItem({
          platform,
          title: title.trim(),
          sellerName: sellerName.trim() || '未标注卖家',
          category,
          sourceUrl: sourceUrl.trim(),
          currentPrice: numPrice,
          salesSignal: salesSignal.trim() || undefined,
          serviceTiers: serviceTiers.filter((t) => t.name.trim() && t.price > 0),
          description: description.trim(),
          alertConfig: {
            enabled: alertEnabled,
            targetPrice:
              Number.isFinite(numTarget) && numTarget > 0
                ? numTarget
                : Math.max(10, Math.round(numPrice * 0.85)),
            dropPercentThreshold: Number.isFinite(numDrop) && numDrop > 0 ? numDrop : 15,
          },
          copyBreakdown,
          source: sourceTag,
          initialNote: priceNote.trim() || '首次收录报价',
        });
        onItemCreated(res.item, res.triggeredAlert);
        handleResetAndClose();
      }
    } catch (err) {
      setError((err as Error).message || '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const selectedExistingItem = items.find((i) => i.id === targetItemId);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/40"
      onPaste={handlePaste}
    >
      <div
        className={`relative flex h-full w-full flex-col border-l border-[#E2E8F0] bg-white transition-all ${
          mode === 'batch' ? 'max-w-3xl' : 'max-w-2xl'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              收录竞品 / 更新报价
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              支持单条图文解析、最多 10 张截图批量识别入库，或更新已有竞品最新报价
              {activeAiLabel && (
                <>
                  {' '}
                  <span aria-hidden="true">·</span> 当前引擎：{activeAiLabel}
                  {onOpenAiConfig && (
                    <button
                      type="button"
                      onClick={() => {
                        handleResetAndClose();
                        onOpenAiConfig();
                      }}
                      className="ml-1.5 font-medium text-[#2563EB] hover:underline"
                    >
                      切换配置
                    </button>
                  )}
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            className="flex h-9 w-9 items-center justify-center rounded-md text-[#64748B] transition-colors hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            aria-label="关闭抽屉"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#E2E8F0]/70 p-1">
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'new'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              收录为新竞品
            </button>
            <button
              type="button"
              onClick={() => setMode('batch')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                mode === 'batch'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              批量截图入库
            </button>
            <button
              type="button"
              onClick={() => setMode('update')}
              disabled={items.length === 0}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
                mode === 'update'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              更新已有商品最新报价
            </button>
          </div>

          {mode !== 'batch' ? (
            <div className="flex items-center gap-2 text-xs text-[#64748B]">
              <span className={step === 'input' ? 'font-semibold text-[#0F172A]' : ''}>
                1. 粘贴图文/截图
              </span>
              <span aria-hidden="true">/</span>
              <span className={step === 'review' ? 'font-semibold text-[#0F172A]' : ''}>
                2. 核对并入库
              </span>
            </div>
          ) : (
            <div className="text-xs text-[#64748B]">
              1. 批量选图 / 粘贴 <span aria-hidden="true">/</span> 2. AI 队列解析{' '}
              <span aria-hidden="true">/</span> 3. 一键入库
            </div>
          )}
        </div>

        {mode === 'batch' ? (
          <div className="min-h-0 flex-1">
            <BatchCapturePanel
              ref={batchPanelRef}
              activeAiLabel={activeAiLabel}
              onBatchItemsCreated={(created, alerts) => {
                if (onBatchItemsCreated) {
                  onBatchItemsCreated(created, alerts);
                } else {
                  created.forEach((it, idx) => onItemCreated(it, alerts[idx] || null));
                }
              }}
              onClose={handleResetAndClose}
            />
          </div>
        ) : (
          <>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div className="mb-4 flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'update' && (
            <div className="mb-5">
              <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                选择要追踪更新报价的竞品
              </label>
              <select
                value={targetItemId}
                onChange={(e) => setTargetItemId(e.target.value)}
                className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
              >
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    [{platformLabel(it.platform)}] {it.title}（当前 ¥{it.currentPrice} / 目标 ¥
                    {it.alertConfig.targetPrice}）
                  </option>
                ))}
              </select>
            </div>
          )}

          {step === 'input' ? (
            <div className="space-y-5">
              {/* Screenshot paste/upload zone */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-[#334155]">
                    商品详情截图（支持 Ctrl/Cmd+V 直接粘贴或拖拽上传）
                  </label>
                  {imagePreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setImagePreview(null);
                        setImageBase64(null);
                        setImageMimeType(null);
                      }}
                      className="text-xs text-[#DC2626] hover:underline"
                    >
                      移除截图
                    </button>
                  )}
                </div>

                {imagePreview ? (
                  <div className="overflow-hidden rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                    <img
                      src={imagePreview}
                      alt="待解析的商品截图预览"
                      className="max-h-56 w-full rounded object-contain"
                    />
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const droppedFiles = e.dataTransfer.files;
                      if (!droppedFiles || droppedFiles.length === 0) return;
                      if (mode === 'new' && droppedFiles.length > 1) {
                        const filesArr = Array.from(droppedFiles);
                        setMode('batch');
                        setTimeout(() => {
                          void batchPanelRef.current?.addFiles(filesArr);
                        }, 0);
                        return;
                      }
                      void handleImageFile(droppedFiles[0]);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 py-7 text-center transition-colors hover:border-[#2563EB] hover:bg-[#EFF6FF]/40"
                  >
                    <ImagePlus className="h-6 w-6 text-[#64748B]" />
                    <p className="mt-2 text-sm font-medium text-[#0F172A]">
                      点击选择截图，或直接按 Ctrl / Cmd + V 粘贴剪贴板图片
                    </p>
                    <p className="mt-1 text-xs text-[#64748B]">
                      小红书笔记截图、闲鱼商品页长图、SKU 报价表截图均可自动 OCR 解析
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleImageFile(file);
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Pasted text */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                  粘贴小红书 / 闲鱼商品文案或分享口令（与截图二选一或同时提供）
                </label>
                <textarea
                  rows={6}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="例如：把闲鱼商品页标题、价格、套餐描述，或小红书笔记全文直接粘贴到这里，AI 会自动提取报价、服务档位、核心卖点与防扯皮话术..."
                  className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                />
              </div>

              {/* Optional source URL */}
              {mode === 'new' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                    原始商品链接（选填，便于后续回访核价）
                  </label>
                  <input
                    type="text"
                    value={sourceUrl}
                    onChange={(e) => setSourceUrl(e.target.value)}
                    placeholder="https://www.xiaohongshu.com/... 或 https://www.goofish.com/..."
                    className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none"
                  />
                </div>
              )}

              {parsing && (
                <div className="space-y-2.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="flex items-center gap-2 text-xs font-medium text-[#0F172A]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#2563EB]" />
                    正在使用 {activeAiLabel || 'AI 引擎'} 识别商品报价、套餐结构与卖点描述...
                  </div>
                  <div className="h-3 w-3/4 animate-pulse rounded bg-[#E2E8F0]" />
                  <div className="h-3 w-1/2 animate-pulse rounded bg-[#E2E8F0]" />
                </div>
              )}
            </div>
          ) : (
            <form id="capture-review-form" onSubmit={handleSave} className="space-y-5">
              {parsedEngine && sourceTag === 'ai_capture' && (
                <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#475569]">
                  本次解析引擎：<span className="font-medium text-[#0F172A]">{parsedEngine}</span>
                </div>
              )}
              {mode === 'update' ? (
                <div className="space-y-4">
                  {selectedExistingItem && (
                    <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs text-[#475569]">
                      <div className="font-medium text-[#0F172A]">{selectedExistingItem.title}</div>
                      <div className="mt-1.5 flex items-center gap-3 font-mono tabular-nums">
                        <span>上次报价 ¥{selectedExistingItem.currentPrice}</span>
                        <span>·</span>
                        <span>目标预警价 ¥{selectedExistingItem.alertConfig.targetPrice}</span>
                        <span>·</span>
                        <span>
                          状态：{selectedExistingItem.alertConfig.enabled ? '监控中' : '已暂停'}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        最新采集价格（元）
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        value={currentPrice}
                        onChange={(e) => setCurrentPrice(e.target.value)}
                        className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 font-mono text-sm tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        本次变动备注
                      </label>
                      <input
                        type="text"
                        value={priceNote}
                        onChange={(e) => setPriceNote(e.target.value)}
                        placeholder="如：新增低价引流档 / 周末促销降价"
                        className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        来源平台
                      </label>
                      <select
                        value={platform}
                        onChange={(e) => setPlatform(e.target.value as Platform)}
                        className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      >
                        <option value="xiaohongshu">小红书</option>
                        <option value="xianyu">闲鱼</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        技术细分赛道
                      </label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as ServiceCategory)}
                        className="w-full rounded-md border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      >
                        {SERVICE_CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                      商品标题
                    </label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如：FastGPT 本地部署+向量库排错 远程一对一"
                      className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        当前主力价（元）
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="1"
                        required
                        value={currentPrice}
                        onChange={(e) => setCurrentPrice(e.target.value)}
                        className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 font-mono text-sm tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        卖家 / 博主名称
                      </label>
                      <input
                        type="text"
                        value={sellerName}
                        onChange={(e) => setSellerName(e.target.value)}
                        placeholder="卖家昵称"
                        className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                        热度信号（选填）
                      </label>
                      <input
                        type="text"
                        value={salesSignal}
                        onChange={(e) => setSalesSignal(e.target.value)}
                        placeholder="如 120人想要 / 80收藏"
                        className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Alert configuration */}
                  <div className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#0F172A]">
                        降价自动提醒设置
                      </span>
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-[#334155]">
                        <input
                          type="checkbox"
                          checked={alertEnabled}
                          onChange={(e) => setAlertEnabled(e.target.checked)}
                          className="h-4 w-4 rounded border-[#CBD5E1] accent-[#0F172A]"
                        />
                        启用降价预警
                      </label>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <div>
                        <label className="mb-1 block text-xs text-[#64748B]">
                          低于目标价触发（元）
                        </label>
                        <input
                          type="number"
                          min="1"
                          value={targetPrice}
                          onChange={(e) => setTargetPrice(e.target.value)}
                          className="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs text-[#64748B]">
                          或单次降幅达到（%）
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="90"
                          value={dropPercentThreshold}
                          onChange={(e) => setDropPercentThreshold(e.target.value)}
                          className="w-full rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1.5 font-mono text-sm tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Service tiers */}
                  <div>
                    <div className="mb-2 flex items-center justify-between">
                      <label className="text-xs font-medium text-[#334155]">
                        竞品报价阶梯 / SKU 规格（选填）
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setServiceTiers([...serviceTiers, { name: '', price: 50, scope: '' }])
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#2563EB] hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        添加档位
                      </button>
                    </div>
                    {serviceTiers.length > 0 && (
                      <div className="space-y-2">
                        {serviceTiers.map((tier, idx) => (
                          <div
                            key={idx}
                            className="grid grid-cols-12 items-center gap-2 rounded-md border border-[#E2E8F0] p-2"
                          >
                            <input
                              type="text"
                              placeholder="档位名称"
                              value={tier.name}
                              onChange={(e) => {
                                const next = [...serviceTiers];
                                next[idx] = { ...next[idx], name: e.target.value };
                                setServiceTiers(next);
                              }}
                              className="col-span-4 rounded border border-[#E2E8F0] px-2 py-1 text-xs text-[#0F172A]"
                            />
                            <input
                              type="number"
                              placeholder="价格"
                              value={tier.price}
                              onChange={(e) => {
                                const next = [...serviceTiers];
                                next[idx] = { ...next[idx], price: Number(e.target.value) };
                                setServiceTiers(next);
                              }}
                              className="col-span-2 rounded border border-[#E2E8F0] px-2 py-1 font-mono text-xs tabular-nums text-[#0F172A]"
                            />
                            <input
                              type="text"
                              placeholder="包含服务范围"
                              value={tier.scope}
                              onChange={(e) => {
                                const next = [...serviceTiers];
                                next[idx] = { ...next[idx], scope: e.target.value };
                                setServiceTiers(next);
                              }}
                              className="col-span-5 rounded border border-[#E2E8F0] px-2 py-1 text-xs text-[#0F172A]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setServiceTiers(serviceTiers.filter((_, i) => i !== idx))
                              }
                              className="col-span-1 flex justify-center text-[#94A3B8] hover:text-[#DC2626]"
                              aria-label="删除档位"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Full Description */}
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[#334155]">
                      完整商品描述原文
                    </label>
                    <textarea
                      rows={6}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="完整保留竞品描述，便于在文案拆解库中研究其卖点结构与防扯皮条款"
                      className="w-full rounded-md border border-[#CBD5E1] px-3 py-2 text-sm leading-relaxed text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </>
              )}
            </form>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5">
          {step === 'input' ? (
            <>
              <button
                type="button"
                onClick={handleSkipToManual}
                className="text-xs font-medium text-[#475569] hover:text-[#0F172A]"
              >
                跳过 AI，直接手动填写
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={parsing || (!rawText.trim() && !imageBase64)}
                  onClick={handleParseAI}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-45"
                >
                  {parsing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {parsing ? 'AI 解析中...' : 'AI 自动解析入库'}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('input')}
                className="text-xs font-medium text-[#475569] hover:text-[#0F172A]"
              >
                返回上一步
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  form="capture-review-form"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-45"
                >
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {mode === 'update' ? '确认更新报价并检测提醒' : '确认收录商品'}
                </button>
              </div>
            </>
          )}
        </div>
          </>
        )}
      </div>
    </div>
  );
}
