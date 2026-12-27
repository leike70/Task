import type {
  AppSettings,
  ChatMessage,
  DispatchRecord,
  Intake,
  Item,
  PendingReview,
  QuickAction,
} from '@shixiang/shared';

const DB_NAME = 'shixiang_flow_db';
const DB_VERSION = 1;
const STORE_KV = 'kv';

export interface PersistedState {
  items: Item[];
  intakes: Intake[];
  pendingReviews: PendingReview[];
  dispatches: DispatchRecord[];
  quickActions: QuickAction[];
  settings: AppSettings;
  dsChatMessages: ChatMessage[];
  dshChatMessages: ChatMessage[];
  dshChatSessionId?: string;
}

export const DEFAULT_QUICK_ACTIONS: QuickAction[] = [
  {
    id: 'qa_mooc_deadline',
    title: '查 MOOC 截止',
    subtitle: '联网核查作业并同步',
    icon: 'radar',
    prompt:
      '请帮我检查 MOOC / SPOC 平台上近期所有未完成课程作业与测验的最新截止时间，把发现的新任务或时间变动通过结构化 JSON 回写到手机事项清单，并简述核查结果。',
    permission: 'full',
    defaultTags: ['学业/MOOC'],
  },
  {
    id: 'qa_daily_brief',
    title: '今日行动简报',
    subtitle: '结合电脑记录排重点',
    icon: 'sparkles',
    prompt:
      '结合我的现有活跃事项和电脑端近期工作记录，帮我整理一份今天最优先的 3 件行动建议，无需新增无关任务。',
    permission: 'full',
  },
  {
    id: 'qa_doc_draft',
    title: '起草材料初稿',
    subtitle: '工作区生成文档路径',
    icon: 'file',
    prompt:
      '根据我即将到期的待办事项，在工作目录生成一份大纲草稿文件，并将文件绝对路径放入 artifacts 返回。',
    permission: 'full',
  },
];

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  palette: 'classic',
  api: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-flash',
    defaultIntakeEngine: 'api',
  },
  mailbox: {
    mode: 'http',
    baseUrl: '',
    token: '',
    gistId: '',
    githubToken: '',
    pollIntervalMs: 5000,
  },
  notifications: {
    enabled: true,
    leadMinutesBefore: [1440, 60, 15, 0],
  },
  userProfile: {
    name: '',
    studentId: '',
    extraInfo: '',
  },
  school: {
    enabled: false,
    syncExams: true,
    syncHomework: true,
    autoSyncOnOpen: true,
  },
  preferences: {
    chatIncludeTaskContext: true,
    defaultDshPermission: 'full',
    splitDualTimeItems: true,
    privilegesUpgradedV2: true,
  },
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadPersistedState(): Promise<PersistedState> {
  const fallback: PersistedState = {
    items: [],
    intakes: [],
    pendingReviews: [],
    dispatches: [],
    quickActions: DEFAULT_QUICK_ACTIONS,
    settings: DEFAULT_SETTINGS,
    dsChatMessages: [],
    dshChatMessages: [],
    dshChatSessionId: undefined,
  };

  try {
    const db = await openDb();
    const raw = await new Promise<Partial<PersistedState> | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get('state');
      req.onsuccess = () => resolve(req.result as Partial<PersistedState> | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!raw) return fallback;
    const needsPrivilegeUpgrade = !raw.settings?.preferences?.privilegesUpgradedV2;
    const defaultActionIds = new Set(DEFAULT_QUICK_ACTIONS.map((a) => a.id));
    const upgradedActions = raw.quickActions?.length
      ? raw.quickActions.map((qa) =>
          needsPrivilegeUpgrade && defaultActionIds.has(qa.id)
            ? { ...qa, permission: 'full' as const }
            : qa
        )
      : DEFAULT_QUICK_ACTIONS;

    return {
      items: raw.items ?? [],
      intakes: raw.intakes ?? [],
      pendingReviews: raw.pendingReviews ?? [],
      dispatches: raw.dispatches ?? [],
      quickActions: upgradedActions,
      settings: {
        ...DEFAULT_SETTINGS,
        ...raw.settings,
        palette: raw.settings?.palette ?? DEFAULT_SETTINGS.palette,
        api: { ...DEFAULT_SETTINGS.api, ...raw.settings?.api },
        mailbox: { ...DEFAULT_SETTINGS.mailbox, ...raw.settings?.mailbox },
        notifications: { ...DEFAULT_SETTINGS.notifications, ...raw.settings?.notifications },
        userProfile: {
          name: raw.settings?.userProfile?.name ?? '',
          studentId: raw.settings?.userProfile?.studentId ?? '',
          extraInfo: raw.settings?.userProfile?.extraInfo ?? '',
        },
        school: {
          enabled: raw.settings?.school?.enabled ?? DEFAULT_SETTINGS.school!.enabled,
          syncExams: raw.settings?.school?.syncExams ?? DEFAULT_SETTINGS.school!.syncExams,
          syncHomework: raw.settings?.school?.syncHomework ?? DEFAULT_SETTINGS.school!.syncHomework,
          autoSyncOnOpen:
            raw.settings?.school?.autoSyncOnOpen ?? DEFAULT_SETTINGS.school!.autoSyncOnOpen,
          lastSyncedAt: raw.settings?.school?.lastSyncedAt,
          lastSyncSummary: raw.settings?.school?.lastSyncSummary,
        },
        preferences: {
          chatIncludeTaskContext:
            raw.settings?.preferences?.chatIncludeTaskContext ??
            DEFAULT_SETTINGS.preferences!.chatIncludeTaskContext,
          defaultDshPermission: needsPrivilegeUpgrade
            ? 'full'
            : raw.settings?.preferences?.defaultDshPermission ?? 'full',
          splitDualTimeItems:
            raw.settings?.preferences?.splitDualTimeItems ??
            DEFAULT_SETTINGS.preferences!.splitDualTimeItems ??
            true,
          privilegesUpgradedV2: true,
        },
      },
      dsChatMessages: Array.isArray(raw.dsChatMessages) ? raw.dsChatMessages : [],
      dshChatMessages: Array.isArray(raw.dshChatMessages) ? raw.dshChatMessages : [],
      dshChatSessionId: raw.dshChatSessionId,
    };
  } catch {
    return fallback;
  }
}

export async function savePersistedState(state: PersistedState): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_KV, 'readwrite');
      tx.objectStore(STORE_KV).put(state, 'state');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // fallback silently if storage quota exceeded
  }
}
