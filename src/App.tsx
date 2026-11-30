import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Bell,
  Download,
  FileText,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  Menu,
  Plus,
  Radar,
  Radio,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AiProviderConfigPublic,
  CompetitorItem,
  MyListingDraft,
  PriceAlertEvent,
  StoreData,
} from './types';
import { api, platformLabel, sendBrowserNotification } from './lib/api';
import { auth } from './lib/firebase';
import {
  clearLocalSession,
  getLocalSession,
  subscribeLocalSession,
  type LocalAuthSession,
} from './lib/localAuth';
import AuthGate from './components/AuthGate';
import RadarView from './components/RadarView';
import MonitorView from './components/MonitorView';
import CopyLibraryView from './components/CopyLibraryView';
import AlertsView from './components/AlertsView';
import WorkbenchView from './components/WorkbenchView';
import AiConfigView from './components/AiConfigView';
import CaptureModal from './components/CaptureModal';
import ItemDetailDrawer from './components/ItemDetailDrawer';

type NavSection = 'radar' | 'monitor' | 'copy' | 'alerts' | 'workbench' | 'ai-settings';

const NAV_ITEMS: Array<{ id: NavSection; label: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'radar', label: '价格雷达总览', subtitle: '竞品波动追踪与打卡', icon: Radar },
  { id: 'monitor', label: '自动盯盘监控', subtitle: 'AI 筛选与自动追价', icon: Radio },
  { id: 'copy', label: '竞品文案拆解', subtitle: '原文阅读与并排对比', icon: FileText },
  { id: 'alerts', label: '降价提醒中心', subtitle: '阈值规则与外部推送', icon: Bell },
  { id: 'workbench', label: '我的上架工坊', subtitle: '远程排错定价与文案', icon: Layers },
  { id: 'ai-settings', label: 'AI 接入配置', subtitle: '第三方模型地址与加密密钥', icon: KeyRound },
];

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [localSession, setLocalSessionState] = useState<LocalAuthSession | null>(() =>
    getLocalSession()
  );
  const [authReady, setAuthReady] = useState(() => !auth);

  const activeUser = localSession
    ? {
        uid: localSession.user.uid,
        label: localSession.user.displayName || localSession.user.username,
        provider: 'local' as const,
      }
    : firebaseUser
      ? {
          uid: firebaseUser.uid,
          label: firebaseUser.email || firebaseUser.displayName || '已登录用户',
          provider: 'firebase' as const,
        }
      : null;

  const [section, setSection] = useState<NavSection>('radar');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [store, setStore] = useState<StoreData>({ items: [], alerts: [], drafts: [] });
  const [aiConfig, setAiConfig] = useState<AiProviderConfigPublic | null>(null);
  const [aiConfigLoading, setAiConfigLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureTargetItemId, setCaptureTargetItemId] = useState<string | null>(null);
  const [workbenchRefIds, setWorkbenchRefIds] = useState<string[]>([]);

  const [toast, setToast] = useState<{ message: string; tone: 'neutral' | 'alert' } | null>(null);
  const [confirmClearSeed, setConfirmClearSeed] = useState(false);
  const [clearingSeed, setClearingSeed] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const showToast = (message: string, tone: 'neutral' | 'alert' = 'neutral') => {
    setToast({ message, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    return subscribeLocalSession((next) => {
      setLocalSessionState(next);
      if (!next && !auth?.currentUser) {
        setStore({ items: [], alerts: [], drafts: [] });
        setAiConfig(null);
        setSelectedItemId(null);
      }
    });
  }, []);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      return;
    }
    // Never hang indefinitely on login check if Google endpoints are unreachable in mainland networks
    const fallbackTimer = setTimeout(() => {
      setAuthReady(true);
    }, 1500);

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      clearTimeout(fallbackTimer);
      setFirebaseUser(nextUser);
      setAuthReady(true);
      if (!nextUser && !getLocalSession()) {
        setStore({ items: [], alerts: [], drafts: [] });
        setAiConfig(null);
        setSelectedItemId(null);
      }
    });
    return () => {
      clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  const loadData = async () => {
    setLoading(true);
    setAiConfigLoading(true);
    setLoadError(null);
    try {
      const [data, aiCfgRes] = await Promise.all([
        api.getStore(),
        api.getAiConfig().catch(() => ({ config: null })),
      ]);
      setStore(data);
      if (aiCfgRes.config) {
        setAiConfig(aiCfgRes.config);
      }
    } catch (err) {
      setLoadError((err as Error).message || '加载数据失败，请刷新重试');
    } finally {
      setLoading(false);
      setAiConfigLoading(false);
    }
  };

  useEffect(() => {
    if (authReady && activeUser) {
      loadData();
    }
  }, [authReady, activeUser?.uid]);

  const handleSignOut = async () => {
    if (localSession) {
      clearLocalSession();
    }
    if (auth && firebaseUser) {
      await signOut(auth).catch(() => {});
    }
    setStore({ items: [], alerts: [], drafts: [] });
    setAiConfig(null);
    setSelectedItemId(null);
  };

  const handleAlertTriggered = (triggeredAlert: PriceAlertEvent | null) => {
    if (!triggeredAlert) return;
    setStore((prev) => ({
      ...prev,
      alerts: [triggeredAlert, ...prev.alerts],
    }));
    const notifText = `${triggeredAlert.itemTitle}：¥${triggeredAlert.previousPrice} → ¥${triggeredAlert.newPrice}（${triggeredAlert.reason}）`;
    sendBrowserNotification(
      `价脉雷达 · ${platformLabel(triggeredAlert.platform)}降价提醒`,
      notifText
    );
    showToast(`降价提醒已触发：${notifText}`, 'alert');
  };

  const handleItemCreated = (item: CompetitorItem, triggeredAlert: PriceAlertEvent | null) => {
    setStore((prev) => ({
      ...prev,
      items: [item, ...prev.items],
    }));
    if (triggeredAlert) {
      handleAlertTriggered(triggeredAlert);
    } else {
      showToast(`已收录新竞品「${item.title.slice(0, 20)}」`);
    }
  };

  const handleBatchItemsCreated = (
    createdItems: CompetitorItem[],
    triggeredAlerts: PriceAlertEvent[]
  ) => {
    if (createdItems.length === 0) return;
    setStore((prev) => ({
      ...prev,
      items: [...createdItems, ...prev.items],
      alerts: triggeredAlerts.length > 0 ? [...triggeredAlerts, ...prev.alerts] : prev.alerts,
    }));
    if (triggeredAlerts.length > 0) {
      showToast(
        `已批量入库 ${createdItems.length} 条竞品，并触发 ${triggeredAlerts.length} 条降价预警`,
        'alert'
      );
    } else {
      showToast(`已成功批量入库 ${createdItems.length} 条竞品数据`);
    }
  };

  const handleItemUpdated = (updated: CompetitorItem) => {
    setStore((prev) => ({
      ...prev,
      items: prev.items.map((i) => (i.id === updated.id ? updated : i)),
    }));
  };

  const handleMonitorItemsSynced = (
    syncedItems: CompetitorItem[],
    triggeredAlerts: PriceAlertEvent[]
  ) => {
    if (syncedItems.length === 0 && triggeredAlerts.length === 0) return;
    setStore((prev) => {
      const byId = new Map(syncedItems.map((it) => [it.id, it]));
      const existingIds = new Set(prev.items.map((it) => it.id));
      const updatedExisting = prev.items.map((it) => byId.get(it.id) || it);
      const brandNew = syncedItems.filter((it) => !existingIds.has(it.id));

      const existingAlertIds = new Set(prev.alerts.map((a) => a.id));
      const newAlerts = triggeredAlerts.filter((a) => !existingAlertIds.has(a.id));

      return {
        ...prev,
        items: [...brandNew, ...updatedExisting],
        alerts: newAlerts.length > 0 ? [...newAlerts, ...prev.alerts] : prev.alerts,
      };
    });
    if (triggeredAlerts.length > 0) {
      const first = triggeredAlerts[0];
      sendBrowserNotification(
        `价脉雷达 · 自动盯盘触发降价提醒`,
        `${first.itemTitle}：¥${first.previousPrice} → ¥${first.newPrice}`
      );
    }
  };

  const handlePriceUpdated = (updated: CompetitorItem, triggeredAlert: PriceAlertEvent | null) => {
    handleItemUpdated(updated);
    if (triggeredAlert) {
      handleAlertTriggered(triggeredAlert);
    } else {
      showToast(`已更新「${updated.title.slice(0, 18)}」最新报价 ¥${updated.currentPrice}`);
    }
  };

  const handleItemDeleted = (id: string) => {
    setStore((prev) => ({
      ...prev,
      items: prev.items.filter((i) => i.id !== id),
      alerts: prev.alerts.filter((a) => a.itemId !== id),
    }));
    if (selectedItemId === id) setSelectedItemId(null);
    showToast('已删除该监控商品');
  };

  const handleDraftSaved = (saved: MyListingDraft) => {
    setStore((prev) => {
      const exists = prev.drafts.some((d) => d.id === saved.id);
      return {
        ...prev,
        drafts: exists
          ? prev.drafts.map((d) => (d.id === saved.id ? saved : d))
          : [saved, ...prev.drafts],
      };
    });
    showToast('上架草稿已保存到本地草稿箱');
  };

  const handleDraftDeleted = (id: string) => {
    setStore((prev) => ({
      ...prev,
      drafts: prev.drafts.filter((d) => d.id !== id),
    }));
    showToast('草稿已删除');
  };

  const handleExportJSON = () => {
    const blob = new Blob([JSON.stringify(store, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jiamai-radar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 JSON 数据备份');
  };

  const handleImportJSON = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as StoreData;
      const updated = await api.importStore(parsed);
      setStore(updated);
      showToast(`已成功导入 ${updated.items.length} 条竞品监控数据`);
    } catch (err) {
      showToast((err as Error).message || '导入失败：请检查 JSON 备份文件格式');
    }
  };

  const seedItemCount = store.items.filter((i) =>
    i.priceHistory.some((p) => p.source === 'seed')
  ).length;
  const hasSeedData =
    seedItemCount > 0 ||
    store.alerts.some((a) => a.id.startsWith('alert-seed-')) ||
    store.drafts.some((d) => d.id.startsWith('draft-seed-'));

  const handleClearSeedData = async () => {
    setClearingSeed(true);
    try {
      const res = await api.clearSeedData();
      setStore(res.store);
      if (selectedItemId && !res.store.items.some((i) => i.id === selectedItemId)) {
        setSelectedItemId(null);
      }
      setConfirmClearSeed(false);
      showToast(`已清空 ${res.removedItems} 条示例竞品及相关模拟数据，你收录的真实数据不受影响`);
    } catch (err) {
      showToast((err as Error).message || '清空示例数据失败');
    } finally {
      setClearingSeed(false);
    }
  };

  const selectedItem = store.items.find((i) => i.id === selectedItemId) || null;
  const unreadAlertsCount = store.alerts.filter((a) => !a.read).length;
  const currentNavMeta = NAV_ITEMS.find((n) => n.id === section) || NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-5">
          <span className="text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
            价脉雷达
          </span>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#64748B] lg:hidden"
            aria-label="关闭导航"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="space-y-1 p-3">
          {NAV_ITEMS.map((nav) => {
            const Icon = nav.icon;
            const active = section === nav.id;
            return (
              <button
                key={nav.id}
                type="button"
                onClick={() => {
                  setSection(nav.id);
                  setMobileNavOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-md px-3 py-2.5 text-left transition-colors ${
                  active
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]'
                }`}
              >
                <span className="flex items-center gap-2.5 whitespace-nowrap">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="text-sm font-medium">{nav.label}</span>
                </span>
                {nav.id === 'alerts' && unreadAlertsCount > 0 && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      active ? 'text-white' : 'text-[#16A34A]'
                    }`}
                  >
                    {unreadAlertsCount}
                  </span>
                )}
                {nav.id === 'ai-settings' && aiConfig?.enabled && (
                  <span
                    className={`text-[11px] font-medium ${
                      active ? 'text-white/90' : 'text-[#16A34A]'
                    }`}
                  >
                    已启用
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Data Backup Utilities */}
      <div className="border-t border-[#E2E8F0] p-4 space-y-2">
        <div className="text-xs text-[#64748B]">
          远程部署排错 · 竞品情报库
        </div>
        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={handleExportJSON}
            className="inline-flex items-center gap-1 font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            导出备份
          </button>
          <span className="text-[#CBD5E1]" aria-hidden="true">
            /
          </span>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="inline-flex items-center gap-1 font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            导入恢复
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportJSON(f);
              e.target.value = '';
            }}
          />
        </div>
        {hasSeedData && (
          <div className="pt-1">
            {confirmClearSeed ? (
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={clearingSeed}
                  onClick={handleClearSeedData}
                  className="font-medium text-[#DC2626] hover:underline disabled:opacity-50 whitespace-nowrap"
                >
                  {clearingSeed ? '清空中...' : '确认清空示例'}
                </button>
                <span className="text-[#CBD5E1]" aria-hidden="true">
                  /
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmClearSeed(false)}
                  className="text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearSeed(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] hover:text-[#DC2626] whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                一键清空示例数据
              </button>
            )}
          </div>
        )}
        {activeUser && (
          <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0] pt-2.5 text-xs">
            <span className="truncate text-[#475569]" title={activeUser.label}>
              {activeUser.label}
            </span>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex shrink-0 items-center gap-1 text-[#64748B] hover:text-[#0F172A] whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出
            </button>
          </div>
        )}
      </div>
    </div>
  );

  if (!authReady && !activeUser) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-sm text-[#64748B]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        正在验证账号状态...
      </div>
    );
  }

  if (!activeUser) {
    return <AuthGate />;
  }

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Fixed Left Sidebar (248px) */}
      <aside className="hidden w-[248px] shrink-0 border-r border-[#E2E8F0] bg-white lg:block">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-[248px] border-r border-[#E2E8F0] bg-white shadow-lg">
            {renderSidebarContent()}
          </div>
          <div
            className="flex-1 bg-[#0F172A]/35"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Right Main Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Single-Row Top Header: Contextual Breadcrumb on Left, 1 Primary CTA on Right */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] lg:hidden"
              aria-label="打开导航菜单"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-sm whitespace-nowrap truncate">
              <span className="text-[#64748B]">工作台</span>
              <span className="text-[#CBD5E1]" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-[#0F172A]">{currentNavMeta.label}</span>
              <span className="hidden text-xs text-[#64748B] md:inline">
                · {currentNavMeta.subtitle}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setCaptureTargetItemId(null);
              setCaptureOpen(true);
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            收录竞品
          </button>
        </header>

        {/* Live In-App Toast Banner */}
        {toast && (
          <div
            className={`flex items-center justify-between gap-4 border-b px-6 py-2.5 text-xs ${
              toast.tone === 'alert'
                ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                : 'border-[#E2E8F0] bg-white text-[#334155]'
            }`}
          >
            <span className="font-medium">{toast.message}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-current opacity-70 hover:opacity-100"
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Workspace Viewport */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6">
          {!loading && !loadError && hasSeedData && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs">
              <span className="text-[#475569]">
                当前包含 <span className="font-mono font-semibold tabular-nums text-[#0F172A]">{seedItemCount}</span>{' '}
                条预置模拟示例数据（链接仅作演示参考；清空不会删除你自己录入的真实数据）
              </span>
              {confirmClearSeed ? (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={clearingSeed}
                    onClick={handleClearSeedData}
                    className="rounded bg-[#DC2626] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#B91C1C] disabled:opacity-50 whitespace-nowrap"
                  >
                    {clearingSeed ? '清空中...' : '确认清空'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearSeed(false)}
                    className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearSeed(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-[#CBD5E1] bg-white px-3 py-1 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5 text-[#64748B]" />
                  一键清空示例数据
                </button>
              )}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-24 text-sm text-[#64748B]">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              正在加载竞品价格与文案数据...
            </div>
          ) : loadError ? (
            <div className="rounded-md border border-[#FECACA] bg-white p-8 text-center">
              <p className="text-sm font-medium text-[#B91C1C]">{loadError}</p>
              <button
                type="button"
                onClick={loadData}
                className="mt-4 rounded-md bg-[#0F172A] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E293B]"
              >
                重新加载
              </button>
            </div>
          ) : section === 'radar' ? (
            <RadarView
              items={store.items}
              alerts={store.alerts}
              onSelectItem={(item) => setSelectedItemId(item.id)}
              onOpenCaptureNew={() => {
                setCaptureTargetItemId(null);
                setCaptureOpen(true);
              }}
              onOpenCaptureUpdate={(itemId) => {
                setCaptureTargetItemId(itemId);
                setCaptureOpen(true);
              }}
              onGoToAlerts={() => setSection('alerts')}
            />
          ) : section === 'monitor' ? (
            <MonitorView
              alerts={store.alerts}
              activeAiLabel={
                aiConfig?.enabled
                  ? `${aiConfig.providerName || '第三方 AI'} (${aiConfig.model})`
                  : '内置默认引擎'
              }
              onItemImported={handleItemCreated}
              onItemsBatchSynced={handleMonitorItemsSynced}
              onSendItemToWorkbench={(itemId) => {
                setWorkbenchRefIds([itemId]);
                setSection('workbench');
              }}
              onOpenItem={(itemId) => {
                setSelectedItemId(itemId);
              }}
              onGoToAlerts={() => setSection('alerts')}
              onNotify={showToast}
            />
          ) : section === 'copy' ? (
            <CopyLibraryView
              items={store.items}
              onItemUpdated={handleItemUpdated}
              onSendToWorkbench={(ids) => {
                setWorkbenchRefIds(ids);
                setSection('workbench');
              }}
            />
          ) : section === 'alerts' ? (
            <AlertsView
              items={store.items}
              alerts={store.alerts}
              activeAiLabel={
                aiConfig?.enabled
                  ? `${aiConfig.providerName || '第三方 AI'} (${aiConfig.model})`
                  : '内置默认引擎'
              }
              onItemUpdated={handleItemUpdated}
              onAlertsUpdated={(nextAlerts) =>
                setStore((prev) => ({ ...prev, alerts: nextAlerts }))
              }
              onOpenItem={(item) => setSelectedItemId(item.id)}
              onTriggerTestToast={(msg) => showToast(msg, 'alert')}
            />
          ) : section === 'workbench' ? (
            <WorkbenchView
              items={store.items}
              drafts={store.drafts}
              preselectedRefIds={workbenchRefIds}
              onDraftSaved={handleDraftSaved}
              onDraftDeleted={handleDraftDeleted}
            />
          ) : (
            <AiConfigView
              config={aiConfig}
              loading={aiConfigLoading}
              onConfigChanged={setAiConfig}
              onNotify={showToast}
            />
          )}
        </main>
      </div>

      {/* Global Capture Modal */}
      <CaptureModal
        open={captureOpen}
        items={store.items}
        defaultTargetItemId={captureTargetItemId}
        activeAiLabel={
          aiConfig?.enabled
            ? `${aiConfig.providerName || '第三方 AI'} (${aiConfig.model})`
            : '内置默认引擎'
        }
        onOpenAiConfig={() => setSection('ai-settings')}
        onClose={() => {
          setCaptureOpen(false);
          setCaptureTargetItemId(null);
        }}
        onItemCreated={handleItemCreated}
        onBatchItemsCreated={handleBatchItemsCreated}
        onPriceUpdated={handlePriceUpdated}
      />

      {/* Item Detail & Price Chart Drawer */}
      <ItemDetailDrawer
        item={selectedItem}
        onClose={() => setSelectedItemId(null)}
        onItemUpdated={handleItemUpdated}
        onPriceRecorded={handlePriceUpdated}
        onItemDeleted={handleItemDeleted}
        onSendToWorkbench={(itemId) => {
          setSelectedItemId(null);
          setWorkbenchRefIds([itemId]);
          setSection('workbench');
        }}
      />
    </div>
  );
}
