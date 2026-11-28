import React, { useImperativeHandle, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CompetitorItem,
  CopyBreakdown,
  Platform,
  PriceAlertEvent,
  ServiceCategory,
  ServiceTier,
} from '../types';
import { api, SERVICE_CATEGORIES } from '../lib/api';
import { compressScreenshotFile } from '../lib/imageCompress';

const MAX_BATCH_FILES = 10;
const PARSE_CONCURRENCY = 2;

export type BatchItemStatus = 'pending' | 'parsing' | 'ready' | 'error' | 'saving' | 'saved';

interface BatchQueueItem {
  id: string;
  fileName: string;
  preview: string;
  base64: string;
  mimeType: string;
  status: BatchItemStatus;
  selected: boolean;
  error?: string;
  engine?: string;
  // Editable structured fields after AI parsing
  platform: Platform;
  category: ServiceCategory;
  title: string;
  sellerName: string;
  currentPrice: string;
  targetPrice: string;
  salesSignal: string;
  description: string;
  serviceTiers: ServiceTier[];
  copyBreakdown?: Omit<CopyBreakdown, 'analyzedAt'>;
  expanded?: boolean;
}

export interface BatchCapturePanelHandle {
  addFiles: (files: FileList | File[]) => Promise<void>;
  reset: () => void;
}

interface BatchCapturePanelProps {
  activeAiLabel?: string;
  onBatchItemsCreated: (items: CompetitorItem[], triggeredAlerts: PriceAlertEvent[]) => void;
  onClose: () => void;
}

const BatchCapturePanel = React.forwardRef<BatchCapturePanelHandle, BatchCapturePanelProps>(
  ({ activeAiLabel, onBatchItemsCreated, onClose }, ref) => {
    const [queue, setQueue] = useState<BatchQueueItem[]>([]);
    const [batchError, setBatchError] = useState<string | null>(null);
    const [runningParse, setRunningParse] = useState(false);
    const [runningSave, setRunningSave] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const addFiles = async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (incoming.length === 0) {
        setBatchError('请选择或粘贴 PNG、JPG、WEBP 格式的商品截图');
        return;
      }

      const remainingSlots = MAX_BATCH_FILES - queue.length;
      if (remainingSlots <= 0) {
        setBatchError(`单次批量最多支持 ${MAX_BATCH_FILES} 张截图，请先移除部分或入库后再添加。`);
        return;
      }

      const filesToProcess = incoming.slice(0, remainingSlots);
      if (incoming.length > remainingSlots) {
        setBatchError(`单次最多支持 ${MAX_BATCH_FILES} 张截图，已自动截取前 ${remainingSlots} 张加入队列。`);
      } else {
        setBatchError(null);
      }

      const nextItems: BatchQueueItem[] = [];
      for (const file of filesToProcess) {
        try {
          const compressed = await compressScreenshotFile(file);
          nextItems.push({
            id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            fileName: file.name || `剪贴板截图-${nextItems.length + 1}.jpg`,
            preview: compressed.preview,
            base64: compressed.base64,
            mimeType: compressed.mimeType,
            status: 'pending',
            selected: false,
            platform: 'xianyu',
            category: '综合远程排错',
            title: '',
            sellerName: '',
            currentPrice: '',
            targetPrice: '',
            salesSignal: '',
            description: '',
            serviceTiers: [],
            expanded: false,
          });
        } catch (err) {
          setBatchError((err as Error).message || '部分图片读取失败');
        }
      }

      if (nextItems.length > 0) {
        setQueue((prev) => [...prev, ...nextItems]);
      }
    };

    useImperativeHandle(ref, () => ({
      addFiles,
      reset: () => {
        setQueue([]);
        setBatchError(null);
        setRunningParse(false);
        setRunningSave(false);
      },
    }));

    const updateQueueItem = (id: string, patch: Partial<BatchQueueItem>) => {
      setQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    };

    const removeQueueItem = (id: string) => {
      setQueue((prev) => prev.filter((item) => item.id !== id));
    };

    const parseSingleItem = async (target: BatchQueueItem) => {
      updateQueueItem(target.id, { status: 'parsing', error: undefined });
      try {
        const { parsed, engine } = await api.parseListingAI({
          imageBase64: target.base64,
          imageMimeType: target.mimeType,
        });
        const priceNum = Number(parsed.currentPrice) > 0 ? Number(parsed.currentPrice) : 50;
        const suggestedTarget = Math.max(10, Math.round(priceNum * 0.85));

        updateQueueItem(target.id, {
          status: 'ready',
          selected: true,
          error: undefined,
          engine: engine || activeAiLabel,
          platform: parsed.platform,
          category: parsed.category,
          title: parsed.title || '未命名竞品',
          sellerName: parsed.sellerName || '未标注卖家',
          currentPrice: String(priceNum),
          targetPrice: String(suggestedTarget),
          salesSignal: parsed.salesSignal || '',
          description: parsed.description || '',
          serviceTiers: parsed.serviceTiers || [],
          copyBreakdown: parsed.copyBreakdown,
        });
      } catch (err) {
        updateQueueItem(target.id, {
          status: 'error',
          selected: false,
          error: (err as Error).message || 'AI 解析失败，请重试',
        });
      }
    };

    const runBatchParse = async (onlyFailed = false) => {
      const targets = queue.filter((item) =>
        onlyFailed ? item.status === 'error' : item.status === 'pending' || item.status === 'error'
      );
      if (targets.length === 0) return;

      setBatchError(null);
      setRunningParse(true);

      let cursor = 0;
      const worker = async () => {
        while (cursor < targets.length) {
          const current = targets[cursor];
          cursor += 1;
          await parseSingleItem(current);
        }
      };

      const workers = Array.from(
        { length: Math.min(PARSE_CONCURRENCY, targets.length) },
        () => worker()
      );
      await Promise.all(workers);
      setRunningParse(false);
    };

    const handleBatchSave = async () => {
      const toSave = queue.filter((item) => item.status === 'ready' && item.selected);
      if (toSave.length === 0) {
        setBatchError('请至少勾选 1 条已解析成功的竞品再入库');
        return;
      }

      setBatchError(null);
      setRunningSave(true);

      const createdItems: CompetitorItem[] = [];
      const triggeredAlerts: PriceAlertEvent[] = [];
      let failedCount = 0;

      for (const item of toSave) {
        const priceNum = Number(item.currentPrice);
        if (!item.title.trim() || !Number.isFinite(priceNum) || priceNum <= 0) {
          updateQueueItem(item.id, {
            status: 'ready',
            error: '标题不能为空，且价格必须为正数',
          });
          failedCount += 1;
          continue;
        }

        updateQueueItem(item.id, { status: 'saving', error: undefined });
        try {
          const targetNum = Number(item.targetPrice);
          const res = await api.createItem({
            platform: item.platform,
            title: item.title.trim(),
            sellerName: item.sellerName.trim() || '未标注卖家',
            category: item.category,
            sourceUrl: '',
            currentPrice: priceNum,
            salesSignal: item.salesSignal.trim() || undefined,
            serviceTiers: item.serviceTiers.filter((t) => t.name.trim() && t.price > 0),
            description: item.description.trim(),
            alertConfig: {
              enabled: true,
              targetPrice:
                Number.isFinite(targetNum) && targetNum > 0
                  ? targetNum
                  : Math.max(10, Math.round(priceNum * 0.85)),
              dropPercentThreshold: 15,
            },
            copyBreakdown: item.copyBreakdown,
            source: 'ai_capture',
            initialNote: '批量截图 AI 解析入库',
          });
          createdItems.push(res.item);
          if (res.triggeredAlert) triggeredAlerts.push(res.triggeredAlert);
          updateQueueItem(item.id, { status: 'saved', selected: false, error: undefined });
        } catch (err) {
          failedCount += 1;
          updateQueueItem(item.id, {
            status: 'ready',
            error: (err as Error).message || '入库失败，请重试',
          });
        }
      }

      setRunningSave(false);

      if (createdItems.length > 0) {
        onBatchItemsCreated(createdItems, triggeredAlerts);
      }

      if (failedCount === 0 && createdItems.length > 0) {
        const hasRemainingUnsaved = queue.some(
          (q) => !toSave.some((s) => s.id === q.id) && q.status !== 'saved'
        );
        if (!hasRemainingUnsaved) {
          setQueue([]);
          onClose();
        }
      } else if (failedCount > 0) {
        setBatchError(`已成功入库 ${createdItems.length} 条，另有 ${failedCount} 条保存失败，请检查标红项后重试。`);
      }
    };

    const pendingCount = queue.filter((q) => q.status === 'pending').length;
    const parsingCount = queue.filter((q) => q.status === 'parsing').length;
    const readyCount = queue.filter((q) => q.status === 'ready').length;
    const errorCount = queue.filter((q) => q.status === 'error').length;
    const savedCount = queue.filter((q) => q.status === 'saved').length;
    const selectedReadyCount = queue.filter((q) => q.status === 'ready' && q.selected).length;
    const completedParseCount = readyCount + errorCount + savedCount;
    const progressPct =
      queue.length > 0 ? Math.round((completedParseCount / queue.length) * 100) : 0;

    const allReadySelected = readyCount > 0 && selectedReadyCount === readyCount;

    return (
      <div className="flex h-full flex-col">
        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {batchError && (
            <div className="mb-4 flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{batchError}</span>
            </div>
          )}

          {/* Multi-file Dropzone */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (e.dataTransfer.files?.length) {
                void addFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => !runningParse && !runningSave && fileInputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-4 text-center transition-colors hover:border-[#2563EB] hover:bg-[#EFF6FF]/40 ${
              queue.length > 0 ? 'py-4' : 'py-8'
            }`}
          >
            <ImagePlus className="h-6 w-6 text-[#64748B]" />
            <p className="mt-2 text-sm font-medium text-[#0F172A]">
              点击多选 / 拖拽最多 {MAX_BATCH_FILES} 张竞品截图，或连续按 Ctrl / Cmd + V 粘贴加入队列
            </p>
            <p className="mt-1 text-xs text-[#64748B]">
              当前已选 {queue.length} / {MAX_BATCH_FILES} 张 · 自动压缩并双并发排队调用{' '}
              {activeAiLabel || 'AI 引擎'} 提取报价、套餐与文案拆解
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void addFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </div>

          {/* Progress & Batch Controls */}
          {queue.length > 0 && (
            <div className="mt-4 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[#334155]">
                  <span>总计 {queue.length} 张</span>
                  {parsingCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-[#2563EB]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      解析中 {parsingCount}
                    </span>
                  )}
                  {readyCount > 0 && <span className="text-[#15803D]">待入库 {readyCount}</span>}
                  {savedCount > 0 && <span className="text-[#0F172A]">已入库 {savedCount}</span>}
                  {errorCount > 0 && <span className="text-[#B91C1C]">失败 {errorCount}</span>}
                </div>
                <div className="flex items-center gap-3">
                  {readyCount > 0 && (
                    <button
                      type="button"
                      disabled={runningParse || runningSave}
                      onClick={() =>
                        setQueue((prev) =>
                          prev.map((q) =>
                            q.status === 'ready' ? { ...q, selected: !allReadySelected } : q
                          )
                        )
                      }
                      className="text-xs font-medium text-[#2563EB] hover:underline disabled:opacity-40"
                    >
                      {allReadySelected ? '取消全选' : '全选待入库'}
                    </button>
                  )}
                  {errorCount > 0 && !runningParse && (
                    <button
                      type="button"
                      onClick={() => void runBatchParse(true)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      重试失败项 ({errorCount})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={runningParse || runningSave}
                    onClick={() => {
                      setQueue([]);
                      setBatchError(null);
                    }}
                    className="text-xs text-[#64748B] hover:text-[#DC2626] disabled:opacity-40"
                  >
                    清空队列
                  </button>
                </div>
              </div>
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                <div
                  className="h-full bg-[#0F172A] transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Queue Cards */}
          {queue.length > 0 && (
            <div className="mt-4 space-y-3">
              {queue.map((item, idx) => (
                <div
                  key={item.id}
                  className={`rounded-md border p-3.5 transition-colors ${
                    item.status === 'saved'
                      ? 'border-[#BBF7D0] bg-[#F0FDF4]/60'
                      : item.status === 'error'
                        ? 'border-[#FECACA] bg-[#FEF2F2]/50'
                        : 'border-[#E2E8F0] bg-white'
                  }`}
                >
                  {/* Card Top Row */}
                  <div className="flex items-start gap-3">
                    {item.status === 'ready' && (
                      <input
                        type="checkbox"
                        checked={item.selected}
                        disabled={runningSave}
                        onChange={(e) => updateQueueItem(item.id, { selected: e.target.checked })}
                        aria-label={`选择第 ${idx + 1} 张截图`}
                        className="mt-1 h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#0F172A]"
                      />
                    )}
                    <img
                      src={item.preview}
                      alt={item.fileName}
                      className="h-16 w-12 shrink-0 rounded border border-[#E2E8F0] bg-[#F8FAFC] object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="font-mono text-xs text-[#64748B]">#{idx + 1}</span>
                          <span className="truncate text-xs font-medium text-[#0F172A]">
                            {item.fileName}
                          </span>
                          {item.status === 'pending' && (
                            <span className="text-[11px] text-[#64748B]">· 待解析</span>
                          )}
                          {item.status === 'parsing' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB]">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              AI 解析中...
                            </span>
                          )}
                          {item.status === 'ready' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D]">
                              <CheckCircle2 className="h-3 w-3" />
                              解析完成
                            </span>
                          )}
                          {item.status === 'saving' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB]">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              正在入库...
                            </span>
                          )}
                          {item.status === 'saved' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#15803D]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              已入库
                            </span>
                          )}
                          {item.status === 'error' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B91C1C]">
                              <AlertCircle className="h-3 w-3" />
                              解析失败
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.status === 'error' && !runningParse && (
                            <button
                              type="button"
                              onClick={() => void parseSingleItem(item)}
                              className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2 py-0.5 text-[11px] font-medium text-[#334155] hover:bg-[#F8FAFC]"
                            >
                              <RotateCcw className="h-3 w-3" />
                              重试
                            </button>
                          )}
                          {item.status === 'ready' && (
                            <button
                              type="button"
                              onClick={() =>
                                updateQueueItem(item.id, { expanded: !item.expanded })
                              }
                              className="inline-flex items-center gap-0.5 text-[11px] text-[#475569] hover:text-[#0F172A]"
                            >
                              {item.expanded ? (
                                <>
                                  收起详情
                                  <ChevronUp className="h-3.5 w-3.5" />
                                </>
                              ) : (
                                <>
                                  查看正文
                                  <ChevronDown className="h-3.5 w-3.5" />
                                </>
                              )}
                            </button>
                          )}
                          {item.status !== 'parsing' && item.status !== 'saving' && (
                            <button
                              type="button"
                              onClick={() => removeQueueItem(item.id)}
                              className="text-[#94A3B8] hover:text-[#DC2626]"
                              aria-label="移除该截图"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {item.error && (
                        <p className="mt-1.5 text-xs text-[#B91C1C]">{item.error}</p>
                      )}

                      {/* Editable compact grid once parsed */}
                      {(item.status === 'ready' || item.status === 'saving' || item.status === 'saved') && (
                        <div className="mt-2.5 space-y-2">
                          <input
                            type="text"
                            value={item.title}
                            disabled={item.status !== 'ready'}
                            onChange={(e) => updateQueueItem(item.id, { title: e.target.value })}
                            placeholder="商品标题"
                            className="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] disabled:text-[#475569]"
                          />
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            <select
                              value={item.platform}
                              disabled={item.status !== 'ready'}
                              onChange={(e) =>
                                updateQueueItem(item.id, { platform: e.target.value as Platform })
                              }
                              className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                            >
                              <option value="xianyu">闲鱼</option>
                              <option value="xiaohongshu">小红书</option>
                            </select>
                            <select
                              value={item.category}
                              disabled={item.status !== 'ready'}
                              onChange={(e) =>
                                updateQueueItem(item.id, {
                                  category: e.target.value as ServiceCategory,
                                })
                              }
                              className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                            >
                              {SERVICE_CATEGORIES.map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                            <div className="relative">
                              <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 font-mono text-[11px] text-[#64748B]">
                                ¥
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                min="1"
                                value={item.currentPrice}
                                disabled={item.status !== 'ready'}
                                onChange={(e) =>
                                  updateQueueItem(item.id, { currentPrice: e.target.value })
                                }
                                placeholder="价格"
                                title="当前主力价"
                                className="w-full rounded border border-[#CBD5E1] bg-white py-1 pr-2 pl-5 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                              />
                            </div>
                            <div className="relative">
                              <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-[10px] text-[#64748B]">
                                警¥
                              </span>
                              <input
                                type="number"
                                min="1"
                                value={item.targetPrice}
                                disabled={item.status !== 'ready'}
                                onChange={(e) =>
                                  updateQueueItem(item.id, { targetPrice: e.target.value })
                                }
                                placeholder="预警价"
                                title="降价目标预警价"
                                className="w-full rounded border border-[#CBD5E1] bg-white py-1 pr-2 pl-7 font-mono text-xs tabular-nums text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC]"
                              />
                            </div>
                            <input
                              type="text"
                              value={item.sellerName}
                              disabled={item.status !== 'ready'}
                              onChange={(e) =>
                                updateQueueItem(item.id, { sellerName: e.target.value })
                              }
                              placeholder="卖家昵称"
                              className="col-span-2 rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none disabled:bg-[#F8FAFC] sm:col-span-1"
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                            {item.salesSignal && <span>热度：{item.salesSignal}</span>}
                            <span>SKU 档位：{item.serviceTiers.length} 个</span>
                            <span>
                              文案拆解：{item.copyBreakdown ? '已生成 5 维洞察' : '未生成'}
                            </span>
                            {item.engine && <span>引擎：{item.engine}</span>}
                          </div>

                          {item.expanded && (
                            <div className="mt-2 space-y-2 border-t border-[#E2E8F0] pt-2">
                              <textarea
                                rows={4}
                                value={item.description}
                                disabled={item.status !== 'ready'}
                                onChange={(e) =>
                                  updateQueueItem(item.id, { description: e.target.value })
                                }
                                className="w-full rounded border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs leading-relaxed text-[#334155] focus:border-[#2563EB] focus:outline-none"
                              />
                              {item.copyBreakdown?.differentiationGap && (
                                <div className="rounded bg-[#F8FAFC] px-2.5 py-1.5 text-[11px] text-[#475569]">
                                  <span className="font-medium text-[#0F172A]">差异化空位：</span>
                                  {item.copyBreakdown.differentiationGap}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Batch Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-6 py-3.5">
          <span className="text-xs text-[#64748B]">
            {queue.length === 0
              ? '支持批量上传闲鱼/小红书商品长图，自动完成 OCR、报价提取与五维文案拆解'
              : pendingCount + errorCount > 0
                ? `还有 ${pendingCount + errorCount} 张未完成解析`
                : `已勾选 ${selectedReadyCount} 条准备批量入库`}
          </span>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={runningParse || runningSave}
              onClick={onClose}
              className="rounded-md border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-45"
            >
              关闭
            </button>

            {(pendingCount > 0 || (errorCount > 0 && readyCount === 0)) && (
              <button
                type="button"
                disabled={runningParse || runningSave}
                onClick={() => void runBatchParse(false)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#2563EB] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:opacity-45"
              >
                {runningParse ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {runningParse
                  ? `批量解析中 (${completedParseCount}/${queue.length})...`
                  : `开始批量 AI 解析 (${pendingCount + errorCount} 张)`}
              </button>
            )}

            {readyCount > 0 && (
              <button
                type="button"
                disabled={runningParse || runningSave || selectedReadyCount === 0}
                onClick={() => void handleBatchSave()}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-45"
              >
                {runningSave && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {runningSave
                  ? '正在批量入库...'
                  : `一键批量入库 (${selectedReadyCount} 条)`}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);

BatchCapturePanel.displayName = 'BatchCapturePanel';

export default BatchCapturePanel;
