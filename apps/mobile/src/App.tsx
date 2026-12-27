import { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { CalendarDays, CheckSquare, MessageSquare, Plus } from 'lucide-react';
import {
  classifyItemBucket,
  getCalendarDayDiff,
  getPrimaryTimestamp,
  isItemOverdue,
  type Item,
} from '@shixiang/shared';
import { CalendarView } from './components/CalendarView';
import { CaptureSheet } from './components/CaptureSheet';
import { ChatView } from './components/ChatView';
import { DispatchCenterSheet } from './components/DispatchCenterSheet';
import { DispatchPromptSheet } from './components/DispatchPromptSheet';
import { Header, type HomeViewFilter } from './components/Header';
import { HomeTimeline } from './components/HomeTimeline';
import { ItemDetailSheet } from './components/ItemDetailSheet';
import { PendingReviewPanel } from './components/PendingReviewPanel';
import { SettingsSheet, type SettingsSubPage } from './components/SettingsSheet';
import { SheetDialog } from './components/SheetDialog';
import { subscribeNotificationTap } from './lib/native-bridge';
import {
  checkForAppUpdate,
  formatBytes,
  loadUpdatePreferences,
  saveUpdatePreferences,
  shouldAutoCheckNow,
  type ReleaseUpdateInfo,
} from './lib/updater';
import { useAppStore } from './store/useAppStore';

export function App() {
  const store = useAppStore();
  const [activeTab, setActiveTab] = useState<'home' | 'calendar' | 'chat'>('home');
  const [homeFilter, setHomeFilter] = useState<HomeViewFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [capturePrefill, setCapturePrefill] = useState<string | null>(null);
  const [dispatchCenterOpen, setDispatchCenterOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialPage, setSettingsInitialPage] = useState<SettingsSubPage>('root');
  const [detailItemId, setDetailItemId] = useState<string | null>(null);
  const [dispatchItem, setDispatchItem] = useState<Item | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<ReleaseUpdateInfo | null>(null);
  const [updateBannerOpen, setUpdateBannerOpen] = useState(false);

  // Silent launch update check (respects 12h cooldown & skipped version)
  useEffect(() => {
    const prefs = loadUpdatePreferences();
    if (!shouldAutoCheckNow(prefs)) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkForAppUpdate()
        .then((info) => {
          if (cancelled) return;
          if (info.hasUpdate) {
            setAvailableUpdate(info);
            const latestPrefs = loadUpdatePreferences();
            if (latestPrefs.skippedVersion !== info.latestVersion) {
              setUpdateBannerOpen(true);
            }
          }
        })
        .catch(() => {
          // stay silent on network errors during background launch check
        });
    }, 2500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (store.incomingShare) {
      setCaptureOpen(true);
    }
  }, [store.incomingShare]);

  // Android "Open with Task" (ACTION_VIEW) jumps straight into Built-in DS chat
  useEffect(() => {
    if (store.incomingDsFile) {
      setCaptureOpen(false);
      setSettingsOpen(false);
      setDispatchCenterOpen(false);
      setDetailItemId(null);
      setDispatchItem(null);
      setActiveTab('chat');
    }
  }, [store.incomingDsFile]);

  // Clicking a scheduled Android reminder opens that exact item detail sheet
  useEffect(() => {
    return subscribeNotificationTap((itemId) => {
      setActiveTab('home');
      setDetailItemId(itemId);
    });
  }, []);

  // Native Android back gesture/button handling:
  // 1) close topmost overlay/sheet -> 2) return to home tab -> 3) double-back within 2s exits app
  const backStateRef = useRef({
    dispatchItem: null as Item | null,
    detailItemId: null as string | null,
    captureOpen: false,
    dispatchCenterOpen: false,
    settingsOpen: false,
    updateBannerOpen: false,
    activeTab: 'home' as 'home' | 'calendar' | 'chat',
  });
  backStateRef.current = {
    dispatchItem,
    detailItemId,
    captureOpen,
    dispatchCenterOpen,
    settingsOpen,
    updateBannerOpen,
    activeTab,
  };
  const lastBackPressAtRef = useRef(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    let removeListener: (() => void) | undefined;

    void CapApp.addListener('backButton', () => {
      const s = backStateRef.current;
      if (s.updateBannerOpen) {
        setUpdateBannerOpen(false);
        return;
      }
      if (s.dispatchItem) {
        setDispatchItem(null);
        return;
      }
      if (s.detailItemId) {
        setDetailItemId(null);
        return;
      }
      if (s.captureOpen) {
        setCaptureOpen(false);
        setCapturePrefill(null);
        store.clearIncomingShare();
        return;
      }
      if (s.dispatchCenterOpen) {
        setDispatchCenterOpen(false);
        return;
      }
      if (s.settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (s.activeTab !== 'home') {
        setActiveTab('home');
        return;
      }

      const now = Date.now();
      if (now - lastBackPressAtRef.current < 2000) {
        void CapApp.exitApp();
      } else {
        lastBackPressAtRef.current = now;
        store.showToast('再划一次返回退出 Task');
      }
    }).then((handle) => {
      if (!active) {
        void handle.remove();
      } else {
        removeListener = () => void handle.remove();
      }
    });

    return () => {
      active = false;
      removeListener?.();
    };
  }, [store.clearIncomingShare, store.showToast]);

  // Always derive detailItem fresh from store.items so completion toggle updates instantly
  const detailItem = useMemo(
    () => (detailItemId ? store.items.find((i) => i.id === detailItemId) ?? null : null),
    [detailItemId, store.items]
  );

  const counts = useMemo(() => {
    const now = Date.now();
    let today = 0;
    let urgent = 0;
    let future = 0;
    let todo = 0;
    let activeTotal = 0;
    for (const item of store.items) {
      const b = classifyItemBucket(item, now);
      if (b !== 'completed') {
        activeTotal++;
      }
      if (item.kind === 'task' && item.status === 'active') {
        todo++;
      }
      if (b === 'urgent') {
        urgent++;
        const ts = getPrimaryTimestamp(item);
        if (isItemOverdue(item, now) || (ts !== null && getCalendarDayDiff(ts, now) <= 0)) {
          today++;
        }
      } else if (b === 'future') {
        future++;
      }
    }
    return { today, urgent, future, todo, activeTotal };
  }, [store.items]);

  const activeDispatchesCount = useMemo(
    () =>
      store.dispatches.filter(
        (d) => d.status === 'queued' || d.status === 'claimed' || d.status === 'running'
      ).length,
    [store.dispatches]
  );

  const openSettingsAt = (page: SettingsSubPage = 'root') => {
    setSettingsInitialPage(page);
    setSettingsOpen(true);
  };

  const detailSourceIntake = useMemo(
    () =>
      detailItem?.sourceIntakeId
        ? store.intakes.find((i) => i.id === detailItem.sourceIntakeId)
        : undefined,
    [detailItem, store.intakes]
  );

  const detailLinkedItem = useMemo(
    () =>
      detailItem?.linkedItemId
        ? store.items.find((i) => i.id === detailItem.linkedItemId) ?? null
        : null,
    [detailItem, store.items]
  );

  const detailDispatches = useMemo(
    () =>
      detailItem
        ? store.dispatches.filter(
            (d) => d.itemId === detailItem.id || d.id === detailItem.sourceDispatchId
          )
        : [],
    [detailItem, store.dispatches]
  );

  return (
    <div className={`app-shell ${activeTab === 'chat' ? 'is-chat-mode' : ''}`}>
      {activeTab === 'home' ? (
        <>
          <Header
            todayCount={counts.today}
            urgentCount={counts.urgent}
            todoCount={counts.todo}
            futureCount={counts.future}
            activeTotalCount={counts.activeTotal}
            activeFilter={homeFilter}
            onSelectFilter={setHomeFilter}
            searchQuery={searchQuery}
            onChangeSearch={setSearchQuery}
            onOpenSettings={() => openSettingsAt('root')}
            hasUpdateBadge={Boolean(availableUpdate?.hasUpdate)}
          />

          <PendingReviewPanel
            reviews={store.pendingReviews}
            items={store.items}
            onApprove={store.approveReview}
            onDismiss={store.dismissReview}
          />

          <main>
            <HomeTimeline
              items={store.items}
              intakes={store.intakes}
              selectedTag={selectedTag}
              activeFilter={homeFilter}
              searchQuery={searchQuery}
              onSelectTag={setSelectedTag}
              onToggleDone={store.toggleItemDone}
              onOpenDetail={(it) => setDetailItemId(it.id)}
              onOpenCapture={() => setCaptureOpen(true)}
              onQuickAddTodo={(title) => store.createManualItem({ kind: 'task', title })}
            />
          </main>
        </>
      ) : activeTab === 'calendar' ? (
        <CalendarView
          items={store.items}
          intakes={store.intakes}
          onToggleDone={store.toggleItemDone}
          onOpenDetail={(it) => setDetailItemId(it.id)}
          onQuickCreateOnDate={(input) => store.createManualItem(input)}
          onQuickCreateDual={(input) => store.createDualEventAndTask(input)}
          onOpenSettings={() => openSettingsAt('root')}
        />
      ) : (
        <ChatView
          dsMessages={store.dsChatMessages}
          dshMessages={store.dshChatMessages}
          dshSessionId={store.dshChatSessionId}
          apiModel={store.settings.api.model}
          hasApiKey={Boolean(store.settings.api.apiKey.trim())}
          includeTaskContext={store.settings.preferences?.chatIncludeTaskContext ?? true}
          defaultDshPermission={store.settings.preferences?.defaultDshPermission ?? 'full'}
          bridgeStatus={store.bridgeStatus}
          directTunnelActive={store.directTunnelActive}
          activeDispatchesCount={activeDispatchesCount}
          isDsBusy={store.isDsBusy}
          incomingDsFile={store.incomingDsFile}
          onConsumeIncomingDsFile={store.clearIncomingDsFile}
          onOpenDispatchCenter={() => setDispatchCenterOpen(true)}
          onSendDs={store.sendDsChatMessage}
          onSendDsh={store.sendDshChatMessage}
          onStopDs={store.stopDsChat}
          onStopDsh={(id) => void store.stopActiveDshChat(id)}
          onApproveDsAction={(mid, aid) => void store.approveDsAction(mid, aid)}
          onRejectDsAction={store.rejectDsAction}
          onClearDs={store.clearDsChat}
          onClearDsh={store.clearDshChat}
          onResetDshSession={store.resetDshChatSession}
          onOpenPreferences={() => openSettingsAt('preferences')}
          onCopyNotice={(msg) => store.showToast(msg)}
          onExtractTextAsIntake={(text) => {
            setCapturePrefill(text);
            setCaptureOpen(true);
          }}
        />
      )}

      {/* Material 3 Extended FAB (Home & Calendar tabs, cleanly above Bottom Navigation Bar) */}
      {(activeTab === 'home' || activeTab === 'calendar') && (
        <div className="m3-fab-anchor">
          <button
            type="button"
            className="m3-extended-fab"
            onClick={() => setCaptureOpen(true)}
            aria-label="投递新事项"
          >
            <Plus size={22} strokeWidth={2.5} />
            <span>投递事项</span>
          </button>
        </div>
      )}

      {/* Material 3 Expressive 3-Tab Navigation Bar: 事项 / 日历 / AI 对话 (DS + DSH) */}
      <nav className="m3-navbar-wrap" aria-label="主导航栏">
        <div className="m3-navbar">
          <button
            type="button"
            className={`m3-nav-item ${activeTab === 'home' ? 'active' : ''}`}
            onClick={() => {
              setDispatchCenterOpen(false);
              setActiveTab('home');
            }}
          >
            <span className="m3-nav-indicator">
              <CheckSquare size={20} strokeWidth={activeTab === 'home' ? 2.4 : 1.9} />
            </span>
            <span className="m3-nav-label">事项</span>
          </button>

          <button
            type="button"
            className={`m3-nav-item ${activeTab === 'calendar' ? 'active' : ''}`}
            onClick={() => {
              setDispatchCenterOpen(false);
              setActiveTab('calendar');
            }}
          >
            <span className="m3-nav-indicator">
              <CalendarDays size={20} strokeWidth={activeTab === 'calendar' ? 2.4 : 1.9} />
            </span>
            <span className="m3-nav-label">日历</span>
          </button>

          <button
            type="button"
            className={`m3-nav-item ${activeTab === 'chat' ? 'active' : ''}`}
            onClick={() => {
              setDispatchCenterOpen(false);
              setActiveTab('chat');
            }}
          >
            <span className="m3-nav-indicator">
              <span className="m3-nav-icon-wrap">
                <MessageSquare size={20} strokeWidth={activeTab === 'chat' ? 2.4 : 1.9} />
                {store.bridgeStatus?.online && <span className="m3-online-dot" />}
              </span>
              {activeDispatchesCount > 0 && (
                <span className="m3-nav-badge">{activeDispatchesCount}</span>
              )}
            </span>
            <span className="m3-nav-label">AI 对话</span>
          </button>
        </div>
      </nav>

      {/* Material 3 Snackbar / Toast */}
      {store.toast && (
        <div className="m3-snackbar" role="status" aria-live="polite">
          <span>{store.toast.message}</span>
          {store.toast.undo && (
            <button
              type="button"
              className="m3-snackbar-action"
              onClick={() => {
                store.toast?.undo?.();
                store.dismissToast();
              }}
            >
              撤销
            </button>
          )}
        </div>
      )}

      {/* Native <dialog> Sheets */}
      <CaptureSheet
        open={captureOpen}
        defaultEngine={store.settings.api.defaultIntakeEngine}
        apiModel={store.settings.api.model}
        hasApiKey={Boolean(store.settings.api.apiKey.trim())}
        bridgeOnline={Boolean(store.bridgeStatus?.online)}
        initialShare={store.incomingShare}
        prefillText={capturePrefill}
        onClose={() => {
          setCaptureOpen(false);
          setCapturePrefill(null);
          store.clearIncomingShare();
        }}
        onSubmit={store.submitIntake}
        onManualCreate={store.createManualItem}
      />

      <ItemDetailSheet
        item={detailItem}
        linkedItem={detailLinkedItem}
        sourceIntake={detailSourceIntake}
        relatedDispatches={detailDispatches}
        onClose={() => setDetailItemId(null)}
        onOpenLinkedItem={(id) => setDetailItemId(id)}
        onSplitDual={store.splitItemIntoEventAndTask}
        onToggleDone={store.toggleItemDone}
        onUpdate={store.updateItem}
        onDelete={store.deleteItem}
        onOpenDispatchForItem={(item) => setDispatchItem(item)}
        onCancelDispatch={(id) => void store.cancelDshDispatch(id)}
        onNotify={(msg) => store.showToast(msg)}
      />

      <DispatchPromptSheet
        item={dispatchItem}
        defaultPermission={store.settings.preferences?.defaultDshPermission ?? 'full'}
        onClose={() => setDispatchItem(null)}
        onSubmit={store.triggerDshDispatch}
      />

      <DispatchCenterSheet
        open={dispatchCenterOpen}
        onClose={() => setDispatchCenterOpen(false)}
        dispatches={store.dispatches}
        bridgeStatus={store.bridgeStatus}
        directTunnelActive={store.directTunnelActive}
        onCancelDispatch={(id) => void store.cancelDshDispatch(id)}
        onCopyText={(text, label) => {
          void navigator.clipboard?.writeText(text);
          store.showToast(`已复制${label}`);
        }}
      />

      <SettingsSheet
        open={settingsOpen}
        initialPage={settingsInitialPage}
        onClose={() => setSettingsOpen(false)}
        settings={store.settings}
        bridgeStatus={store.bridgeStatus}
        directTunnelActive={store.directTunnelActive}
        itemsCount={store.items.length}
        isSyncingSchool={store.isSyncingSchool}
        onSyncSchoolNow={() => store.syncSchoolNow()}
        onSaveSettings={store.setSettings}
        onSetTheme={store.setTheme}
        onSetPalette={store.setPalette}
        onExportBackup={store.exportBackupJson}
        onImportBackup={store.importBackupJson}
        availableUpdate={availableUpdate}
        onUpdateInfoChange={setAvailableUpdate}
      />

      <SheetDialog
        open={Boolean(updateBannerOpen && availableUpdate?.hasUpdate)}
        onClose={() => setUpdateBannerOpen(false)}
        title={`发现新版本 v${availableUpdate?.latestVersion ?? ''}`}
      >
        {availableUpdate && (
          <div className="m3-sheet-stack">
            <div className="m3-surface-card">
              <div className="m3-setting-title" style={{ marginBottom: 4 }}>
                当前 v{availableUpdate.currentVersion} → 最新 v{availableUpdate.latestVersion}
                {availableUpdate.apkSizeBytes
                  ? `（${formatBytes(availableUpdate.apkSizeBytes)}）`
                  : ''}
              </div>
              <pre className="m3-update-notes">
                {availableUpdate.notes || '包含体验优化与问题修复，建议升级到最新版本。'}
              </pre>
            </div>
            <div className="m3-action-bar">
              <button
                type="button"
                className="m3-btn-tonal compact"
                onClick={() => {
                  const p = loadUpdatePreferences();
                  saveUpdatePreferences({ ...p, skippedVersion: availableUpdate.latestVersion });
                  setUpdateBannerOpen(false);
                }}
              >
                忽略此版本
              </button>
              <button
                type="button"
                className="m3-btn-filled"
                style={{ flex: 1 }}
                onClick={() => {
                  setUpdateBannerOpen(false);
                  openSettingsAt('update');
                }}
              >
                前往下载更新
              </button>
            </div>
          </div>
        )}
      </SheetDialog>
    </div>
  );
}
