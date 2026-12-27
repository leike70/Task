import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createId,
  formatExistingItemsForPrompt,
  reconcileCandidates,
  type AppSettings,
  type BridgeHeartbeat,
  type ChatFileAttachment,
  type ChatMessage,
  type ColorPaletteId,
  type DispatchPermission,
  type DispatchRecord,
  type Intake,
  type IntakeAttachment,
  type Item,
  type PendingReview,
} from '@shixiang/shared';
import { sendBuiltInDsChat } from '../lib/ai-chat';
import { analyzeIntakeWithApi } from '../lib/ai-intake';
import {
  DEFAULT_SETTINGS,
  loadPersistedState,
  savePersistedState,
} from '../lib/db';
import {
  cancelMailboxDispatch,
  createMailboxDispatch,
  isMailboxConfigured,
  pollMailboxSnapshot,
} from '../lib/mailbox';
import {
  consumePendingAndroidShare,
  notifyDispatchCompleted,
  rescheduleLocalReminders,
  syncNativeThemeMode,
  triggerHaptic,
  type SharedIntentPayload,
} from '../lib/native-bridge';
import { buildSchoolSyncDrafts, syncSchoolData } from '../lib/school';

export interface ToastState {
  message: string;
  undo?: () => void;
}

function applyColorSchemeMeta(
  theme: AppSettings['theme'],
  palette: ColorPaletteId = 'classic'
): void {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const content = theme === 'system' ? 'light dark' : theme;
  if (meta) meta.setAttribute('content', content);
  document.documentElement.dataset.palette = palette || 'classic';
  void syncNativeThemeMode(theme, palette);
  try {
    if (theme === 'system') {
      localStorage.removeItem('color-scheme');
    } else {
      localStorage.setItem('color-scheme', theme);
    }
    localStorage.setItem('app-palette', palette || 'classic');
  } catch {
    // ignore storage errors
  }
}

export function useAppStore() {
  const [hydrated, setHydrated] = useState(false);
  const [items, setItems] = useState<Item[]>([]);
  const [intakes, setIntakes] = useState<Intake[]>([]);
  const [pendingReviews, setPendingReviews] = useState<PendingReview[]>([]);
  const [dispatches, setDispatches] = useState<DispatchRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [dsChatMessages, setDsChatMessages] = useState<ChatMessage[]>([]);
  const [dshChatMessages, setDshChatMessages] = useState<ChatMessage[]>([]);
  const [dshChatSessionId, setDshChatSessionId] = useState<string | undefined>(undefined);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeHeartbeat | null>(null);
  const [directTunnelActive, setDirectTunnelActive] = useState(false);
  const [isDsBusy, setIsDsBusy] = useState(false);
  const [isSyncingSchool, setIsSyncingSchool] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [incomingShare, setIncomingShare] = useState<SharedIntentPayload | null>(null);
  const [incomingDsFile, setIncomingDsFile] = useState<SharedIntentPayload | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const schoolSyncRunningRef = useRef(false);
  const schoolAutoSyncedRef = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const dsChatRef = useRef(dsChatMessages);
  dsChatRef.current = dsChatMessages;
  const dshChatRef = useRef(dshChatMessages);
  dshChatRef.current = dshChatMessages;
  const dsAbortRef = useRef<AbortController | null>(null);
  const activeDsAssistantIdRef = useRef<string | null>(null);
  const cancelledDshMsgIdsRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((message: string, undo?: () => void) => {
    setToast({ message, undo });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), undo ? 6000 : 3200);
  }, []);

  // Hydrate from local IndexedDB
  useEffect(() => {
    let active = true;
    void (async () => {
      const state = await loadPersistedState();
      if (!active) return;

      setItems(state.items);
      setIntakes(state.intakes);
      setPendingReviews(state.pendingReviews);
      setDispatches(state.dispatches);
      setSettings(state.settings);
      setDsChatMessages(state.dsChatMessages);
      setDshChatMessages(state.dshChatMessages);
      setDshChatSessionId(state.dshChatSessionId);
      applyColorSchemeMeta(state.settings.theme, state.settings.palette ?? 'classic');
      setHydrated(true);

      const shared = await consumePendingAndroidShare();
      if (shared && active) {
        if (shared.target === 'ds_chat') {
          setIncomingDsFile(shared);
        } else {
          setIncomingShare(shared);
        }
      }
    })();

    let appStateHandle: { remove: () => Promise<void> } | null = null;
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (!isActive || !active) return;
        void (async () => {
          const shared = await consumePendingAndroidShare();
          if (shared && active) {
            if (shared.target === 'ds_chat') {
              setIncomingDsFile(shared);
            } else {
              setIncomingShare(shared);
            }
          }
        })();
      }).then((h) => {
        appStateHandle = h;
      });
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const next: AppSettings['theme'] =
          e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'system';
        setSettings((prev) => ({ ...prev, theme: next }));
        applyColorSchemeMeta(next);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
      void appStateHandle?.remove();
    };
  }, [showToast]);

  // Persist to IndexedDB + sync local exact notifications
  useEffect(() => {
    if (!hydrated) return;
    void savePersistedState({
      items,
      intakes,
      pendingReviews,
      dispatches,
      quickActions: [],
      settings,
      dsChatMessages,
      dshChatMessages,
      dshChatSessionId,
    });
    void rescheduleLocalReminders(items, settings.notifications);
  }, [
    hydrated,
    items,
    intakes,
    pendingReviews,
    dispatches,
    settings,
    dsChatMessages,
    dshChatMessages,
    dshChatSessionId,
  ]);

  // Apply theme & palette changes
  const setTheme = useCallback((theme: AppSettings['theme']) => {
    setSettings((prev) => {
      applyColorSchemeMeta(theme, prev.palette ?? 'classic');
      return { ...prev, theme };
    });
  }, []);

  const setPalette = useCallback((palette: ColorPaletteId) => {
    setSettings((prev) => {
      applyColorSchemeMeta(prev.theme, palette);
      return { ...prev, palette };
    });
    void triggerHaptic('light');
  }, []);

  // Two-state header quick toggle following modern-web-guidance:
  // selects opposite of currently rendered scheme; removes override when matching OS.
  const toggleQuickTheme = useCallback(() => {
    const osDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const currentRenderedDark =
      settings.theme === 'dark' || (settings.theme === 'system' && osDark);
    const target: 'light' | 'dark' = currentRenderedDark ? 'light' : 'dark';
    const next: AppSettings['theme'] =
      (target === 'dark' && osDark) || (target === 'light' && !osDark) ? 'system' : target;
    setTheme(next);
    void triggerHaptic('light');
  }, [settings.theme, setTheme]);

  // Poll mailbox for bridge heartbeat & dispatch results
  useEffect(() => {
    if (!hydrated || !isMailboxConfigured(settings.mailbox)) return;
    let cancelled = false;

    let timerId: number | null = null;

    const poll = async () => {
      let fastMode = false;
      try {
        const {
          heartbeat: hb,
          dispatches: remoteDispatches,
          directTunnelActive: tunnelOk,
        } = await pollMailboxSnapshot(settings.mailbox, 40);
        if (cancelled) return;
        setBridgeStatus(hb);
        setDirectTunnelActive(tunnelOk);
        fastMode = tunnelOk;

        if (remoteDispatches.length > 0) {
          const remoteById = new Map(remoteDispatches.map((d) => [d.id, d]));

          // Keep DSH chat bubbles synchronized with remote dispatch status/results
          setDshChatMessages((prevChat) => {
            let changed = false;
            let latestSid: string | undefined;
            const nextChat = prevChat.map((msg) => {
              if (!msg.dispatchId || msg.role !== 'assistant') return msg;
              const remote = remoteById.get(msg.dispatchId);
              if (!remote) return msg;

              if (remote.status === 'completed' && msg.status !== 'done') {
                changed = true;
                const sid = remote.sessionId ?? remote.result?.sessionId;
                if (sid) latestSid = sid;
                const fullText =
                  remote.result?.rawOutputPreview?.trim() ||
                  remote.result?.summary?.trim() ||
                  '电脑版 DSH 已完成执行。';
                return {
                  ...msg,
                  status: 'done' as const,
                  text: fullText,
                  sessionId: sid ?? msg.sessionId,
                  artifacts: remote.result?.artifacts,
                };
              }
              if (remote.status === 'cancelled' && msg.status !== 'done') {
                changed = true;
                return {
                  ...msg,
                  status: 'done' as const,
                  text: '已手动终止电脑版 DSH 任务。',
                  error: undefined,
                };
              }
              if (remote.status === 'failed' && msg.status !== 'error') {
                changed = true;
                return {
                  ...msg,
                  status: 'error' as const,
                  text: remote.error || '电脑版 DSH 执行失败',
                  error: remote.error,
                };
              }
              if (
                (remote.status === 'running' || remote.status === 'claimed') &&
                msg.status !== 'running'
              ) {
                changed = true;
                return {
                  ...msg,
                  status: 'running' as const,
                  text: remote.progressMessage || '电脑版 DSH 正在思考与执行…',
                };
              }
              return msg;
            });
            if (latestSid) {
              queueMicrotask(() => setDshChatSessionId(latestSid));
            }
            return changed ? nextChat : prevChat;
          });

          setDispatches((prev) => {
            const prevMap = new Map(prev.map((d) => [d.id, d]));
            const mergedMap = new Map(prevMap);
            const newlyCompleted: DispatchRecord[] = [];

            for (const remote of remoteDispatches) {
              const old = prevMap.get(remote.id);
              // Prevent stale poll snapshots from briefly flipping a just-cancelled dispatch back to running
              if (
                old?.status === 'cancelled' &&
                remote.status !== 'cancelled' &&
                Date.now() - Date.parse(old.updatedAt) < 15_000
              ) {
                continue;
              }
              const alreadyApplied = Boolean(old?.resultApplied);
              const shouldApply =
                remote.status === 'completed' && !alreadyApplied && Boolean(remote.result);

              if (shouldApply) {
                newlyCompleted.push(remote);
              }
              mergedMap.set(remote.id, {
                ...remote,
                resultApplied: alreadyApplied || shouldApply,
              });
            }

            if (newlyCompleted.length > 0) {
              queueMicrotask(() => {
                for (const finished of newlyCompleted) {
                  const res = finished.result;
                  if (!res) continue;

                  // Attach sessionId back to originating item if bound
                  if (finished.itemId && (finished.sessionId || res.sessionId)) {
                    const sid = finished.sessionId ?? res.sessionId;
                    setItems((curr) =>
                      curr.map((it) =>
                        it.id === finished.itemId ? { ...it, dshSessionId: sid } : it
                      )
                    );
                  }

                  // Apply extractedChanges via unified intake/dispatch write-back rules
                  if (res.extractedChanges && res.extractedChanges.length > 0) {
                    const reconciled = reconcileCandidates({
                      candidates: res.extractedChanges,
                      existingItems: itemsRef.current,
                      source: finished.kind === 'intake_parse' ? 'intake_dsh' : 'dsh_dispatch',
                      sourceType: 'dispatch',
                      sourceId: finished.id,
                      dshSessionId: finished.sessionId ?? res.sessionId,
                      splitDualTimeItems: settings.preferences?.splitDualTimeItems ?? true,
                    });
                    if (reconciled.itemsToCreate.length > 0) {
                      setItems((curr) => [...reconciled.itemsToCreate, ...curr]);
                    }
                    if (reconciled.pendingReviews.length > 0) {
                      setPendingReviews((curr) => [...reconciled.pendingReviews, ...curr]);
                    }
                  }

                  void notifyDispatchCompleted(finished.title, res.summary);
                  showToast(`电脑版 DSH 已完成「${finished.title}」`);
                }
              });
            }

            return [...mergedMap.values()].sort(
              (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
            );
          });
        }
      } catch {
        if (!cancelled) {
          setBridgeStatus(null);
          setDirectTunnelActive(false);
        }
      } finally {
        if (!cancelled) {
          const nextDelay = fastMode
            ? 2500
            : settings.mailbox.mode === 'gist'
              ? Math.max(10_000, settings.mailbox.pollIntervalMs)
              : Math.max(3000, settings.mailbox.pollIntervalMs);
          timerId = window.setTimeout(() => void poll(), nextDelay);
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [hydrated, settings.mailbox, showToast]);

  // Submit Intake ("一股脑投递")
  const submitIntake = useCallback(
    async (params: {
      rawText: string;
      attachments: IntakeAttachment[];
      engine: 'api' | 'dsh';
    }) => {
      const nowIso = new Date().toISOString();
      const intakeId = createId('in');
      const baseIntake: Intake = {
        id: intakeId,
        rawText: params.rawText.trim(),
        attachments: params.attachments,
        engine: params.engine,
        status: 'processing',
        producedItemIds: [],
        pendingReviewIds: [],
        createdAt: nowIso,
      };
      setIntakes((prev) => [baseIntake, ...prev]);

      if (params.engine === 'dsh') {
        try {
          const dispatch = await createMailboxDispatch(settings.mailbox, {
            kind: 'intake_parse',
            title: params.rawText.trim().slice(0, 24) || `截图投递 (${params.attachments.length}张)`,
            prompt:
              params.rawText.trim() ||
              '请仔细查看我附带的截图，提取所有待办任务、日程节点和截止时间并写入 extractedChanges。',
            intakeId,
            permission: settings.preferences?.defaultDshPermission ?? 'full',
            attachments: params.attachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              dataUrl: a.dataUrl,
            })),
            existingItemsSummary: formatExistingItemsForPrompt(itemsRef.current),
          });
          setDispatches((prev) => [dispatch, ...prev]);
          setIntakes((prev) =>
            prev.map((x) =>
              x.id === intakeId ? { ...x, status: 'done', dispatchId: dispatch.id } : x
            )
          );
          showToast('已转交电脑版 DSH 整理，完成后自动回写首页');
          return { autoCreatedCount: 0, pendingCount: 0, queuedForDsh: true };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          setIntakes((prev) =>
            prev.map((x) => (x.id === intakeId ? { ...x, status: 'failed', error: msg } : x))
          );
          throw err;
        }
      }

      // Direct multimodal API intake (e.g. DeepSeek V4.1 Flash)
      try {
        const candidates = await analyzeIntakeWithApi({
          rawText: params.rawText,
          attachments: params.attachments,
          existingItems: itemsRef.current,
          apiConfig: settings.api,
          userProfile: settings.userProfile,
        });

        const { itemsToCreate, pendingReviews: nextReviews } = reconcileCandidates({
          candidates,
          existingItems: itemsRef.current,
          source: 'intake_api',
          sourceType: 'intake',
          sourceId: intakeId,
          nowIso,
          splitDualTimeItems: settings.preferences?.splitDualTimeItems ?? true,
        });

        const createdIds = itemsToCreate.map((i) => i.id);
        const reviewIds = nextReviews.map((r) => r.id);

        if (itemsToCreate.length > 0) {
          setItems((prev) => [...itemsToCreate, ...prev]);
        }
        if (nextReviews.length > 0) {
          setPendingReviews((prev) => [...nextReviews, ...prev]);
        }

        setIntakes((prev) =>
          prev.map((x) =>
            x.id === intakeId
              ? {
                  ...x,
                  status: 'done',
                  producedItemIds: createdIds,
                  pendingReviewIds: reviewIds,
                }
              : x
          )
        );

        void triggerHaptic('medium');
        const msgParts: string[] = [];
        if (createdIds.length > 0) msgParts.push(`已入库 ${createdIds.length} 条事项`);
        if (reviewIds.length > 0) msgParts.push(`${reviewIds.length} 条待确认`);
        if (msgParts.length === 0) msgParts.push('未提取到新的可执行事项');

        showToast(
          msgParts.join('，'),
          createdIds.length > 0 || reviewIds.length > 0
            ? () => {
                setItems((prev) => prev.filter((i) => !createdIds.includes(i.id)));
                setPendingReviews((prev) => prev.filter((r) => !reviewIds.includes(r.id)));
                showToast('已撤销本次入库');
              }
            : undefined
        );

        return {
          autoCreatedCount: createdIds.length,
          pendingCount: reviewIds.length,
          queuedForDsh: false,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setIntakes((prev) =>
          prev.map((x) => (x.id === intakeId ? { ...x, status: 'failed', error: msg } : x))
        );
        throw err;
      }
    },
    [
      settings.api,
      settings.mailbox,
      settings.preferences?.defaultDshPermission,
      settings.preferences?.splitDualTimeItems,
      settings.userProfile,
      showToast,
    ]
  );

  // Dispatch to PC DSH (for an existing item or a quick action)
  const triggerDshDispatch = useCallback(
    async (params: {
      kind: 'item_task' | 'quick_action';
      title: string;
      prompt: string;
      permission: DispatchPermission;
      itemId?: string;
      quickActionId?: string;
      sessionId?: string;
    }) => {
      let attachments: DispatchRecord['attachments'];
      if (params.itemId) {
        const target = itemsRef.current.find((i) => i.id === params.itemId);
        if (target?.sourceIntakeId) {
          const intake = intakes.find((x) => x.id === target.sourceIntakeId);
          if (intake?.attachments.length) {
            attachments = intake.attachments.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              dataUrl: a.dataUrl,
            }));
          }
        }
      }

      const dispatch = await createMailboxDispatch(settings.mailbox, {
        kind: params.kind,
        title: params.title,
        prompt: params.prompt,
        permission: params.permission,
        itemId: params.itemId,
        quickActionId: params.quickActionId,
        sessionId: params.sessionId,
        attachments,
        existingItemsSummary: formatExistingItemsForPrompt(itemsRef.current),
      });

      setDispatches((prev) => [dispatch, ...prev]);
      void triggerHaptic('medium');
      showToast(
        bridgeStatus?.online
          ? `已派单给电脑版 DSH：${params.title}`
          : `电脑当前离线，已入队等待开机自动执行`
      );
      return dispatch;
    },
    [bridgeStatus?.online, intakes, settings.mailbox, showToast]
  );

  const toggleItemDone = useCallback(
    (id: string) => {
      void triggerHaptic('light');
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const nextDone = item.status !== 'done';
          return {
            ...item,
            status: nextDone ? 'done' : 'active',
            completedAt: nextDone ? new Date().toISOString() : null,
            updatedAt: new Date().toISOString(),
            isNew: false,
          };
        })
      );
    },
    []
  );

  const updateItem = useCallback((id: string, patch: Partial<Item>) => {
    setItems((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, ...patch, isNew: false, updatedAt: new Date().toISOString() }
          : item
      )
    );
  }, []);

  const deleteItem = useCallback(
    (id: string) => {
      const removed = itemsRef.current.find((i) => i.id === id);
      setItems((prev) => prev.filter((i) => i.id !== id));
      if (removed) {
        showToast(`已删除「${removed.title}」`, () => {
          setItems((prev) => [removed, ...prev]);
        });
      }
    },
    [showToast]
  );

  const createManualItem = useCallback(
    (input: {
      kind: Item['kind'];
      title: string;
      location?: string;
      summary?: string;
      notes?: string;
      dueAt?: string | null;
      startAt?: string | null;
      tags?: string[];
    }) => {
      const nowIso = new Date().toISOString();
      const item: Item = {
        id: createId('item'),
        kind: input.kind,
        title: input.title.trim(),
        location: input.location?.trim() || undefined,
        summary: input.summary?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        dueAt: input.dueAt ?? null,
        startAt:
          input.startAt !== undefined
            ? input.startAt
            : input.kind === 'event'
              ? input.dueAt ?? null
              : null,
        tags: input.tags?.length ? input.tags : [],
        status: 'active',
        source: 'manual',
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
      };
      setItems((prev) => [item, ...prev]);
      showToast('已添加新事项');
    },
    [showToast]
  );

  const createDualEventAndTask = useCallback(
    (input: {
      title: string;
      location?: string;
      summary?: string;
      notes?: string;
      startAt: string;
      dueAt: string;
      tags?: string[];
    }) => {
      const cleanTitle = input.title.trim().replace(/(?:（开始）|（截止）|\(开始\)|\(截止\))$/, '').trim();
      if (!cleanTitle) return;
      const nowIso = new Date().toISOString();
      const startId = createId('item');
      const dueId = createId('item');
      const baseFields = {
        location: input.location?.trim() || undefined,
        summary: input.summary?.trim() || undefined,
        notes: input.notes?.trim() || undefined,
        tags: input.tags?.length ? input.tags : [],
        status: 'active' as const,
        source: 'manual' as const,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
      };
      const startEvent: Item = {
        ...baseFields,
        id: startId,
        kind: 'event',
        title: `${cleanTitle}（开始）`,
        startAt: input.startAt,
        dueAt: null,
        linkedItemId: dueId,
      };
      const dueTask: Item = {
        ...baseFields,
        id: dueId,
        kind: 'task',
        title: `${cleanTitle}（截止）`,
        startAt: null,
        dueAt: input.dueAt,
        linkedItemId: startId,
      };
      setItems((prev) => [startEvent, dueTask, ...prev]);
      void triggerHaptic('medium');
      showToast('已创建双节点：开始日程 + 截止待办', () => {
        setItems((prev) => prev.filter((x) => x.id !== startId && x.id !== dueId));
      });
    },
    [showToast]
  );

  const splitItemIntoEventAndTask = useCallback(
    (
      id: string,
      override?: {
        title?: string;
        location?: string;
        summary?: string;
        notes?: string;
        startAt?: string | null;
        dueAt?: string | null;
        tags?: string[];
      }
    ) => {
      const origin = itemsRef.current.find((i) => i.id === id);
      if (!origin) return;
      const startAt = override?.startAt !== undefined ? override.startAt : origin.startAt;
      const dueAt = override?.dueAt !== undefined ? override.dueAt : origin.dueAt;
      if (!startAt || !dueAt) {
        showToast('需要同时设置开始时间与截止时间才能拆分');
        return;
      }
      const rawTitle = (override?.title ?? origin.title).trim();
      const baseTitle = rawTitle.replace(/(?:（开始）|（截止）|\(开始\)|\(截止\))$/, '').trim() || rawTitle;
      const nowIso = new Date().toISOString();
      const dueId = createId('item');
      const nextLocation = override?.location !== undefined ? override.location : origin.location;
      const nextSummary = override?.summary !== undefined ? override.summary : origin.summary;
      const nextNotes = override?.notes !== undefined ? override.notes : origin.notes;
      const nextTags = override?.tags !== undefined ? override.tags : origin.tags;

      const dueTask: Item = {
        id: dueId,
        kind: 'task',
        title: `${baseTitle}（截止）`,
        location: nextLocation,
        summary: nextSummary,
        notes: nextNotes,
        startAt: null,
        dueAt,
        endAt: null,
        tags: nextTags,
        status: 'active',
        source: origin.source,
        sourceIntakeId: origin.sourceIntakeId,
        sourceDispatchId: origin.sourceDispatchId,
        linkedItemId: origin.id,
        dshSessionId: origin.dshSessionId,
        createdAt: nowIso,
        updatedAt: nowIso,
        completedAt: null,
      };

      setItems((prev) => {
        const updated = prev.map((it) =>
          it.id === origin.id
            ? {
                ...it,
                kind: 'event' as const,
                title: `${baseTitle}（开始）`,
                location: nextLocation,
                summary: nextSummary,
                notes: nextNotes,
                startAt,
                dueAt: null,
                endAt: null,
                tags: nextTags,
                linkedItemId: dueId,
                updatedAt: nowIso,
                isNew: false,
              }
            : it
        );
        return [dueTask, ...updated];
      });
      void triggerHaptic('medium');
      showToast('已拆分为「开始日程 + 截止待办」');
    },
    [showToast]
  );

  const approveReview = useCallback(
    (reviewId: string) => {
      const rev = pendingReviews.find((r) => r.id === reviewId);
      if (!rev) return;
      const nowIso = new Date().toISOString();

      if (rev.proposedAction === 'update' && rev.targetItemId) {
        setItems((prev) =>
          prev.map((it) =>
            it.id === rev.targetItemId
              ? {
                  ...it,
                  kind: rev.proposedPatch.kind,
                  title: rev.proposedPatch.title,
                  location: rev.proposedPatch.location ?? it.location,
                  summary: rev.proposedPatch.summary ?? it.summary,
                  notes: rev.proposedPatch.notes ?? it.notes,
                  dueAt:
                    rev.proposedPatch.dueAt !== undefined ? rev.proposedPatch.dueAt : it.dueAt,
                  startAt:
                    rev.proposedPatch.startAt !== undefined
                      ? rev.proposedPatch.startAt
                      : it.startAt,
                  endAt:
                    rev.proposedPatch.endAt !== undefined ? rev.proposedPatch.endAt : it.endAt,
                  tags: rev.proposedPatch.tags?.length ? rev.proposedPatch.tags : it.tags,
                  updatedAt: nowIso,
                  isNew: true,
                }
              : it
          )
        );
      } else {
        const created: Item = {
          id: createId('item'),
          kind: rev.proposedPatch.kind,
          title: rev.proposedPatch.title,
          location: rev.proposedPatch.location,
          summary: rev.proposedPatch.summary,
          notes: rev.proposedPatch.notes,
          dueAt: rev.proposedPatch.dueAt ?? null,
          startAt: rev.proposedPatch.startAt ?? null,
          endAt: rev.proposedPatch.endAt ?? null,
          tags: rev.proposedPatch.tags ?? [],
          status: 'active',
          source: rev.sourceType === 'dispatch' ? 'dsh_dispatch' : 'intake_api',
          sourceIntakeId: rev.sourceType === 'intake' ? rev.sourceId : undefined,
          sourceDispatchId: rev.sourceType === 'dispatch' ? rev.sourceId : undefined,
          createdAt: nowIso,
          updatedAt: nowIso,
          completedAt: null,
          isNew: true,
        };
        setItems((prev) => [created, ...prev]);
      }

      setPendingReviews((prev) => prev.filter((r) => r.id !== reviewId));
      void triggerHaptic('light');
      showToast('已确认并更新首页');
    },
    [pendingReviews, showToast]
  );

  const dismissReview = useCallback((reviewId: string) => {
    setPendingReviews((prev) => prev.filter((r) => r.id !== reviewId));
  }, []);

  // Built-in DS multi-turn chat
  const sendDsChatMessage = useCallback(
    async (params: {
      text: string;
      attachments?: IntakeAttachment[];
      files?: ChatFileAttachment[];
      includeTaskContext: boolean;
    }) => {
      const cleanText = params.text.trim();
      const attachments = params.attachments ?? [];
      const files = params.files ?? [];
      if (!cleanText && attachments.length === 0 && files.length === 0) return;

      const nowIso = new Date().toISOString();
      const fallbackLabel =
        files.length > 0
          ? `请分析我发送的 ${files.length} 份文件`
          : `（发送了 ${attachments.length} 张图片）`;
      const userMsg: ChatMessage = {
        id: createId('msg'),
        channel: 'ds',
        role: 'user',
        text: cleanText || fallbackLabel,
        attachments: attachments.length > 0 ? attachments : undefined,
        files: files.length > 0 ? files : undefined,
        createdAt: nowIso,
        status: 'done',
      };
      const assistantId = createId('msg');
      const placeholderMsg: ChatMessage = {
        id: assistantId,
        channel: 'ds',
        role: 'assistant',
        text: '正在思考…',
        createdAt: new Date().toISOString(),
        status: 'sending',
        model: settings.api.model,
      };

      const historySnapshot = dsChatRef.current;
      dsAbortRef.current?.abort();
      const abortController = new AbortController();
      dsAbortRef.current = abortController;
      activeDsAssistantIdRef.current = assistantId;
      setIsDsBusy(true);
      setDsChatMessages((prev) => [...prev, userMsg, placeholderMsg]);
      void triggerHaptic('light');

      try {
        const res = await sendBuiltInDsChat({
          history: historySnapshot,
          userText: cleanText,
          attachments,
          files,
          apiConfig: settings.api,
          existingItems: itemsRef.current,
          includeTaskContext: params.includeTaskContext,
          userProfile: settings.userProfile,
          mailboxConfig: settings.mailbox,
          signal: abortController.signal,
          onProgress: (statusText) => {
            if (abortController.signal.aborted) return;
            setDsChatMessages((prev) =>
              prev.map((m) => (m.id === assistantId ? { ...m, text: statusText } : m))
            );
          },
        });
        if (abortController.signal.aborted) return;
        setDsChatMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  status: 'done',
                  text: res.text,
                  model: res.model,
                  actions: res.actions.length > 0 ? res.actions : undefined,
                  pendingActions: res.pendingActions.length > 0 ? res.pendingActions : undefined,
                }
              : m
          )
        );
      } catch (err) {
        const isAborted =
          abortController.signal.aborted || (err instanceof Error && err.name === 'AbortError');
        if (isAborted) {
          setDsChatMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, status: 'done', text: '已手动终止本次生成。', error: undefined }
                : m
            )
          );
        } else {
          const errMsg = err instanceof Error ? err.message : String(err);
          setDsChatMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId
                ? { ...m, status: 'error', text: errMsg, error: errMsg }
                : m
            )
          );
        }
      } finally {
        if (dsAbortRef.current === abortController) {
          dsAbortRef.current = null;
          activeDsAssistantIdRef.current = null;
          setIsDsBusy(false);
        }
      }
    },
    [bridgeStatus?.online, settings.api, settings.mailbox, settings.userProfile, showToast]
  );

  const approveDsAction = useCallback(
    async (messageId: string, actionId: string) => {
      const msg = dsChatRef.current.find((m) => m.id === messageId);
      const act = msg?.pendingActions?.find((a) => a.id === actionId);
      if (!act || act.status !== 'pending') return;

      const markStatus = (status: 'approved' | 'rejected') => {
        setDsChatMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  pendingActions: m.pendingActions?.map((a) =>
                    a.id === actionId ? { ...a, status } : a
                  ),
                }
              : m
          )
        );
      };

      const p = act.payload;
      if (act.type === 'create_item') {
        const title = String(p.title ?? '').trim();
        const kind = p.kind === 'event' ? 'event' : 'task';
        if (!title) return;
        const createdNow = new Date().toISOString();
        const startAt = typeof p.startAt === 'string' && p.startAt.trim() ? p.startAt.trim() : null;
        const dueAt = typeof p.dueAt === 'string' && p.dueAt.trim() ? p.dueAt.trim() : null;
        const startMs = startAt ? Date.parse(startAt) : Number.NaN;
        const dueMs = dueAt ? Date.parse(dueAt) : Number.NaN;
        const shouldSplit =
          (settings.preferences?.splitDualTimeItems ?? true) &&
          !Number.isNaN(startMs) &&
          !Number.isNaN(dueMs) &&
          Math.abs(dueMs - startMs) >= 60_000 &&
          !/(?:（开始）|（截止）|\(开始\)|\(截止\))$/.test(title);

        if (shouldSplit) {
          const startId = createId('item');
          const dueId = createId('item');
          const baseFields = {
            location: typeof p.location === 'string' && p.location.trim() ? p.location.trim() : undefined,
            summary: typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim() : undefined,
            notes: typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : undefined,
            tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
            status: 'active' as const,
            source: 'intake_api' as const,
            createdAt: createdNow,
            updatedAt: createdNow,
            completedAt: null,
            isNew: true,
          };
          const startEvent: Item = {
            ...baseFields,
            id: startId,
            kind: 'event',
            title: `${title}（开始）`,
            startAt,
            dueAt: null,
            endAt: null,
            linkedItemId: dueId,
          };
          const dueTask: Item = {
            ...baseFields,
            id: dueId,
            kind: 'task',
            title: `${title}（截止）`,
            startAt: null,
            dueAt,
            endAt: null,
            linkedItemId: startId,
          };
          setItems((prev) => [startEvent, dueTask, ...prev]);
          markStatus('approved');
          void triggerHaptic('medium');
          showToast(`已确认并拆为双节点：「${title}」开始日程 + 截止待办`);
        } else {
          const newItem: Item = {
            id: createId('item'),
            kind,
            title,
            location: typeof p.location === 'string' && p.location.trim() ? p.location.trim() : undefined,
            summary: typeof p.summary === 'string' && p.summary.trim() ? p.summary.trim() : undefined,
            notes: typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : undefined,
            dueAt,
            startAt: startAt ?? (kind === 'event' ? dueAt : null),
            endAt: null,
            tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
            status: 'active',
            source: 'intake_api',
            createdAt: createdNow,
            updatedAt: createdNow,
            completedAt: null,
            isNew: true,
          };
          setItems((prev) => [newItem, ...prev]);
          markStatus('approved');
          void triggerHaptic('medium');
          showToast(`已确认并新建「${newItem.title}」`);
        }
      } else if (act.type === 'update_item') {
        const itemId = String(p.itemId ?? '');
        const patch = (p.patch ?? {}) as Partial<Item>;
        const target = itemsRef.current.find((i) => i.id === itemId);
        if (!target) {
          showToast('该事项已不存在');
          markStatus('rejected');
          return;
        }
        const updatedNow = new Date().toISOString();
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== itemId) return it;
            const nextStatus = patch.status ?? it.status;
            return {
              ...it,
              ...patch,
              status: nextStatus,
              completedAt:
                nextStatus === 'done'
                  ? it.completedAt ?? updatedNow
                  : nextStatus === 'active'
                    ? null
                    : it.completedAt,
              updatedAt: updatedNow,
              isNew: false,
            };
          })
        );
        markStatus('approved');
        void triggerHaptic('light');
        showToast(`已确认更新「${target.title}」`);
      } else if (act.type === 'delete_item') {
        const itemId = String(p.itemId ?? '');
        const target = itemsRef.current.find((i) => i.id === itemId);
        if (!target) {
          showToast('该事项已被移除');
          markStatus('rejected');
          return;
        }
        setItems((prev) => prev.filter((it) => it.id !== itemId));
        markStatus('approved');
        void triggerHaptic('medium');
        showToast(`已确认删除「${target.title}」`, () => {
          setItems((prev) => [target, ...prev]);
        });
      } else if (act.type === 'dispatch_to_pc_dsh') {
        if (!isMailboxConfigured(settings.mailbox)) {
          showToast('请先在「设置 → 电脑 DSH 连接」中配对电脑');
          return;
        }
        const title = String(p.title ?? '远程执行任务').slice(0, 28);
        const prompt = String(p.prompt ?? '').trim();
        try {
          const dispatch = await createMailboxDispatch(settings.mailbox, {
            kind: 'quick_action',
            title,
            prompt,
            permission: settings.preferences?.defaultDshPermission ?? 'full',
            existingItemsSummary: formatExistingItemsForPrompt(itemsRef.current),
          });
          setDispatches((prev) => [dispatch, ...prev]);
          markStatus('approved');
          void triggerHaptic('medium');
          showToast(
            bridgeStatus?.online
              ? `已确认并派单给电脑版 DSH：${title}`
              : `已确认入队，电脑上线后自动执行：${title}`
          );
        } catch (err) {
          showToast(`派单失败：${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
    [
      bridgeStatus?.online,
      settings.mailbox,
      settings.preferences?.defaultDshPermission,
      settings.preferences?.splitDualTimeItems,
      showToast,
    ]
  );

  const rejectDsAction = useCallback(
    (messageId: string, actionId: string) => {
      setDsChatMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                pendingActions: m.pendingActions?.map((a) =>
                  a.id === actionId && a.status === 'pending' ? { ...a, status: 'rejected' } : a
                ),
              }
            : m
        )
      );
      void triggerHaptic('light');
      showToast('已取消该操作');
    },
    [showToast]
  );

  const stopDsChat = useCallback(() => {
    const activeId = activeDsAssistantIdRef.current;
    dsAbortRef.current?.abort();
    dsAbortRef.current = null;
    activeDsAssistantIdRef.current = null;
    setIsDsBusy(false);
    if (activeId) {
      setDsChatMessages((prev) =>
        prev.map((m) =>
          m.id === activeId && m.status !== 'done'
            ? { ...m, status: 'done', text: '已手动终止本次生成。', error: undefined }
            : m
        )
      );
    }
    void triggerHaptic('light');
    showToast('已终止内置 DS 任务');
  }, [showToast]);

  const cancelDshDispatch = useCallback(
    async (dispatchId: string) => {
      if (!dispatchId) return;
      const nowIso = new Date().toISOString();
      setDispatches((prev) =>
        prev.map((d) =>
          d.id === dispatchId
            ? {
                ...d,
                status: 'cancelled',
                progressMessage: '已由手机端手动终止',
                error: '任务已手动终止',
                updatedAt: nowIso,
                completedAt: nowIso,
              }
            : d
        )
      );
      setDshChatMessages((prev) =>
        prev.map((m) =>
          m.dispatchId === dispatchId && m.status !== 'done'
            ? { ...m, status: 'done', text: '已手动终止电脑版 DSH 任务。', error: undefined }
            : m
        )
      );
      setBridgeStatus((prev) =>
        prev && prev.currentDispatchId === dispatchId
          ? { ...prev, busy: false, currentDispatchId: undefined, currentDispatchTitle: undefined }
          : prev
      );
      void triggerHaptic('medium');
      showToast('已发送终止指令给电脑版 DSH');

      try {
        await cancelMailboxDispatch(settings.mailbox, dispatchId);
      } catch (err) {
        showToast(`终止指令同步失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [settings.mailbox, showToast]
  );

  const stopActiveDshChat = useCallback(
    async (targetDispatchId?: string) => {
      if (targetDispatchId) {
        await cancelDshDispatch(targetDispatchId);
        return;
      }
      const activeMsg = [...dshChatRef.current]
        .reverse()
        .find(
          (m) =>
            m.role === 'assistant' &&
            (m.status === 'sending' || m.status === 'queued' || m.status === 'running')
        );
      if (activeMsg?.dispatchId) {
        await cancelDshDispatch(activeMsg.dispatchId);
        return;
      }
      if (activeMsg) {
        cancelledDshMsgIdsRef.current.add(activeMsg.id);
        setDshChatMessages((prev) =>
          prev.map((m) =>
            m.id === activeMsg.id
              ? { ...m, status: 'done', text: '已手动终止本次发送。', error: undefined }
              : m
          )
        );
        void triggerHaptic('light');
        showToast('已终止本次 DSH 发送');
        return;
      }
      if (bridgeStatus?.busy && bridgeStatus.currentDispatchId) {
        await cancelDshDispatch(bridgeStatus.currentDispatchId);
      }
    },
    [bridgeStatus?.busy, bridgeStatus?.currentDispatchId, cancelDshDispatch, showToast]
  );

  // PC DSH multi-turn chat over mailbox
  const sendDshChatMessage = useCallback(
    async (params: {
      text: string;
      attachments?: IntakeAttachment[];
      permission: DispatchPermission;
    }) => {
      const cleanText = params.text.trim();
      const attachments = params.attachments ?? [];
      if (!cleanText && attachments.length === 0) return;

      const nowIso = new Date().toISOString();
      const userMsg: ChatMessage = {
        id: createId('msg'),
        channel: 'dsh',
        role: 'user',
        text: cleanText || `（发送了 ${attachments.length} 张图片）`,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: nowIso,
        status: 'done',
      };
      const assistantId = createId('msg');
      const placeholderMsg: ChatMessage = {
        id: assistantId,
        channel: 'dsh',
        role: 'assistant',
        text: '正在写入云端信箱并派发给电脑版 DSH…',
        createdAt: new Date().toISOString(),
        status: 'queued',
      };

      setDshChatMessages((prev) => [...prev, userMsg, placeholderMsg]);
      void triggerHaptic('medium');

      try {
        const dispatch = await createMailboxDispatch(settings.mailbox, {
          kind: 'chat',
          title: (cleanText || '图片对话').slice(0, 28),
          prompt: cleanText || '请查看我发送的截图并回复我。',
          permission: params.permission,
          sessionId: dshChatSessionId,
          attachments: attachments.map((a) => ({
            name: a.name,
            mimeType: a.mimeType,
            dataUrl: a.dataUrl,
          })),
          existingItemsSummary: formatExistingItemsForPrompt(itemsRef.current),
        });

        if (cancelledDshMsgIdsRef.current.has(assistantId)) {
          cancelledDshMsgIdsRef.current.delete(assistantId);
          void cancelMailboxDispatch(settings.mailbox, dispatch.id);
          return;
        }

        setDispatches((prev) => [dispatch, ...prev]);
        setDshChatMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? {
                  ...m,
                  dispatchId: dispatch.id,
                  status: 'queued',
                  text: bridgeStatus?.online
                    ? '已送达云端，等待电脑版 DSH 领单回复（约 10 秒内）…'
                    : '电脑当前离线，已入队等待开机后自动回复…',
                }
              : m
          )
        );
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        setDshChatMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, status: 'error', text: errMsg, error: errMsg }
              : m
          )
        );
      }
    },
    [bridgeStatus?.online, dshChatSessionId, settings.mailbox]
  );

  const clearDsChat = useCallback(() => {
    dsAbortRef.current?.abort();
    dsAbortRef.current = null;
    activeDsAssistantIdRef.current = null;
    setIsDsBusy(false);
    setDsChatMessages([]);
    showToast('已清空内置 DS 对话记录');
  }, [showToast]);

  const clearDshChat = useCallback(() => {
    setDshChatMessages([]);
    setDshChatSessionId(undefined);
    showToast('已开启新的 DSH 会话');
  }, [showToast]);

  const resetDshChatSession = useCallback(() => {
    setDshChatSessionId(undefined);
    showToast('下一条消息将在电脑 DSH 新开独立会话');
  }, [showToast]);

  // Low-battery school sync via pc-bridge -> dzhz :server (manual or 6h-gated on-open)
  const syncSchoolNow = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (schoolSyncRunningRef.current) return;
      schoolSyncRunningRef.current = true;
      setIsSyncingSchool(true);
      try {
        const payload = await syncSchoolData(settings.mailbox);
        const drafts = buildSchoolSyncDrafts(payload, {
          syncExams: settings.school?.syncExams ?? true,
          syncHomework: settings.school?.syncHomework ?? true,
        });

        const nowIso = new Date().toISOString();
        let addedCount = 0;
        let updatedCount = 0;
        let autoDoneCount = 0;

        setItems((prev) => {
          const byExternalId = new Map<string, number>();
          prev.forEach((it, idx) => {
            if (it.externalId) byExternalId.set(it.externalId, idx);
          });

          const next = [...prev];
          const toPrepend: Item[] = [];

          for (const draft of drafts) {
            const existingIdx = byExternalId.get(draft.externalId);
            if (existingIdx !== undefined) {
              const existing = next[existingIdx]!;
              const keepCustomNotes =
                Boolean(existing.notes) && !existing.notes!.includes('来源：岱宗盒子');
              const markCompleted = Boolean(draft.completed) && existing.status === 'active';
              const changed =
                existing.title !== draft.title ||
                (existing.location ?? '') !== (draft.location ?? '') ||
                (existing.startAt ?? null) !== (draft.startAt ?? null) ||
                (existing.endAt ?? null) !== (draft.endAt ?? null) ||
                (existing.dueAt ?? null) !== (draft.dueAt ?? null) ||
                (!keepCustomNotes && (existing.notes ?? '') !== (draft.notes ?? '')) ||
                markCompleted;

              if (changed) {
                if (markCompleted) autoDoneCount += 1;
                else updatedCount += 1;
                next[existingIdx] = {
                  ...existing,
                  title: draft.title,
                  location: draft.location,
                  startAt: draft.startAt ?? null,
                  endAt: draft.endAt ?? null,
                  dueAt: draft.dueAt ?? null,
                  notes: keepCustomNotes ? existing.notes : draft.notes,
                  status: markCompleted ? 'done' : existing.status,
                  completedAt: markCompleted ? nowIso : existing.completedAt,
                  updatedAt: nowIso,
                };
              }
            } else if (!draft.completed) {
              addedCount += 1;
              toPrepend.push({
                id: createId('item'),
                externalId: draft.externalId,
                kind: draft.kind,
                title: draft.title,
                location: draft.location,
                notes: draft.notes,
                startAt: draft.startAt ?? null,
                endAt: draft.endAt ?? null,
                dueAt: draft.dueAt ?? null,
                tags: draft.tags,
                status: 'active',
                source: 'school_dzhz',
                createdAt: nowIso,
                updatedAt: nowIso,
                completedAt: null,
                isNew: true,
              });
            }
          }

          return toPrepend.length > 0 ? [...toPrepend, ...next] : next;
        });

        const parts: string[] = [];
        if (addedCount > 0) parts.push(`新增 ${addedCount} 条`);
        if (updatedCount > 0) parts.push(`更新 ${updatedCount} 条`);
        if (autoDoneCount > 0) parts.push(`自动勾选已提交 ${autoDoneCount} 条`);
        const summary =
          parts.length > 0
            ? parts.join(' · ')
            : `已是最新（考试 ${payload.exams.length} / 作业 ${payload.homework.length}）`;

        setSettings((prev) => ({
          ...prev,
          school: {
            enabled: prev.school?.enabled ?? true,
            autoSyncOnOpen: prev.school?.autoSyncOnOpen ?? true,
            syncExams: prev.school?.syncExams ?? true,
            syncHomework: prev.school?.syncHomework ?? true,
            lastSyncedAt: nowIso,
            lastSyncSummary: summary,
          },
        }));

        if (!opts?.silent || addedCount > 0 || autoDoneCount > 0) {
          void triggerHaptic('light');
          showToast(`校园教务同步完成：${summary}`);
        }
      } catch (err) {
        if (!opts?.silent) {
          showToast(`校园同步失败：${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        schoolSyncRunningRef.current = false;
        setIsSyncingSchool(false);
      }
    },
    [
      settings.mailbox,
      settings.school?.syncExams,
      settings.school?.syncHomework,
      showToast,
    ]
  );

  // Zero-background-drain auto sync: runs at most once per app open when >6h stale and tunnel is live
  useEffect(() => {
    if (
      !hydrated ||
      !directTunnelActive ||
      !settings.school?.enabled ||
      !settings.school?.autoSyncOnOpen ||
      schoolAutoSyncedRef.current
    ) {
      return;
    }
    const lastTs = settings.school.lastSyncedAt ? Date.parse(settings.school.lastSyncedAt) : 0;
    const SIX_HOURS_MS = 6 * 3600 * 1000;
    if (!lastTs || Date.now() - lastTs >= SIX_HOURS_MS) {
      schoolAutoSyncedRef.current = true;
      void syncSchoolNow({ silent: true });
    } else {
      schoolAutoSyncedRef.current = true;
    }
  }, [
    hydrated,
    directTunnelActive,
    settings.school?.enabled,
    settings.school?.autoSyncOnOpen,
    settings.school?.lastSyncedAt,
    syncSchoolNow,
  ]);

  // Safe local JSON backup / merge-restore (never exports API keys or tokens)
  const exportBackupJson = useCallback(() => {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        items,
        intakes,
        pendingReviews,
      },
      null,
      2
    );
  }, [items, intakes, pendingReviews]);

  const importBackupJson = useCallback(
    (rawJson: string): { addedItems: number } => {
      const parsed = JSON.parse(rawJson) as {
        items?: Item[];
        intakes?: Intake[];
        pendingReviews?: PendingReview[];
      };
      if (!Array.isArray(parsed.items)) {
        throw new Error('备份 JSON 格式无效：缺少 items 数组');
      }
      const existingIds = new Set(itemsRef.current.map((i) => i.id));
      const newItems = parsed.items.filter((i) => i && typeof i.id === 'string' && !existingIds.has(i.id));
      if (newItems.length > 0) {
        setItems((prev) => [...newItems, ...prev]);
      }
      if (Array.isArray(parsed.intakes) && parsed.intakes.length > 0) {
        setIntakes((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...parsed.intakes!.filter((x) => !seen.has(x.id)), ...prev];
        });
      }
      if (Array.isArray(parsed.pendingReviews) && parsed.pendingReviews.length > 0) {
        setPendingReviews((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...parsed.pendingReviews!.filter((x) => !seen.has(x.id)), ...prev];
        });
      }
      showToast(`已安全合并导入 ${newItems.length} 条事项（原数据未覆盖）`);
      return { addedItems: newItems.length };
    },
    [showToast]
  );

  return {
    hydrated,
    items,
    intakes,
    pendingReviews,
    dispatches,
    settings,
    setSettings,
    setTheme,
    setPalette,
    toggleQuickTheme,
    bridgeStatus,
    directTunnelActive,
    toast,
    showToast,
    dismissToast: () => setToast(null),
    incomingShare,
    clearIncomingShare: () => setIncomingShare(null),
    incomingDsFile,
    clearIncomingDsFile: () => setIncomingDsFile(null),
    isSyncingSchool,
    syncSchoolNow,
    submitIntake,
    triggerDshDispatch,
    toggleItemDone,
    updateItem,
    deleteItem,
    createManualItem,
    createDualEventAndTask,
    splitItemIntoEventAndTask,
    approveReview,
    dismissReview,
    dsChatMessages,
    dshChatMessages,
    dshChatSessionId,
    isDsBusy,
    sendDsChatMessage,
    sendDshChatMessage,
    stopDsChat,
    stopActiveDshChat,
    cancelDshDispatch,
    approveDsAction,
    rejectDsAction,
    clearDsChat,
    clearDshChat,
    resetDshChatSession,
    exportBackupJson,
    importBackupJson,
  };
}
