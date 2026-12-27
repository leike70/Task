import { useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  GraduationCap,
  Laptop,
  Loader2,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Upload,
  User,
  Wifi,
  Zap,
} from 'lucide-react';
import {
  type AppSettings,
  type BridgeHeartbeat,
  type ColorPaletteId,
  type SchoolStatusSnapshot,
} from '@shixiang/shared';
import { testApiConnection } from '../lib/ai-chat';
import { extractHostLabel, maskSecret } from '../lib/format';
import { getActiveDirectTunnelUrl } from '../lib/mailbox';
import {
  downloadAndInstallApkNative,
  getNativeAppVersion,
  getNotificationDiagnostics,
  getSystemClockSnapshot,
  installDownloadedApkNative,
  isNativeAndroidPlatform,
  openExternalBrowserUrl,
  openInstallUnknownAppsSettings,
  openSystemExactAlarmSettings,
  openSystemNotificationSettings,
  openSystemOverlaySettings,
  sendInstantTestNotification,
  sendTestNotificationNow,
  subscribeApkDownloadProgress,
  type ApkDownloadProgress,
  type NotificationDiagnostics,
} from '../lib/native-bridge';
import {
  BUILTIN_MIRROR_PREFIXES,
  checkForAppUpdate,
  formatBytes,
  GITHUB_RELEASES_PAGE,
  loadUpdatePreferences,
  normalizeVersion,
  resolveDownloadCandidates,
  resolveDownloadUrl,
  saveUpdatePreferences,
  type DownloadMirrorMode,
  type ReleaseUpdateInfo,
  type UpdatePreferences,
} from '../lib/updater';
import {
  fetchSchoolStatus,
  loginSchoolAccount,
  logoutSchoolAccount,
  submitSchoolMfa,
} from '../lib/school';
import { SheetDialog } from './SheetDialog';

export type SettingsSubPage =
  | 'root'
  | 'profile'
  | 'school'
  | 'api'
  | 'dsh'
  | 'preferences'
  | 'theme'
  | 'notifications'
  | 'backup'
  | 'update';

interface SettingsSheetProps {
  open: boolean;
  initialPage?: SettingsSubPage;
  onClose: () => void;
  settings: AppSettings;
  bridgeStatus: BridgeHeartbeat | null;
  directTunnelActive: boolean;
  itemsCount: number;
  isSyncingSchool: boolean;
  onSyncSchoolNow: () => Promise<void>;
  onSaveSettings: (next: AppSettings) => void;
  onSetTheme: (theme: AppSettings['theme']) => void;
  onSetPalette: (palette: ColorPaletteId) => void;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => { addedItems: number };
  availableUpdate?: ReleaseUpdateInfo | null;
  onUpdateInfoChange?: (info: ReleaseUpdateInfo | null) => void;
}

const API_PRESETS = [
  { label: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' },
];

const LEAD_TIME_OPTIONS = [
  { minutes: 1440, label: '提前 1 天提醒' },
  { minutes: 60, label: '提前 1 小时提醒' },
  { minutes: 15, label: '提前 15 分钟提醒' },
  { minutes: 0, label: '到点准时提醒' },
];

const COLOR_PALETTES: Array<{
  id: ColorPaletteId;
  name: string;
  tag: string;
  primary: string;
  clash: string;
  surface: string;
}> = [
  {
    id: 'classic',
    name: '经典谷歌蓝',
    tag: '克制极简 · 默认',
    primary: '#0B57D0',
    clash: '#4285F4',
    surface: '#EDF3FC',
  },
  {
    id: 'klein_orange',
    name: '克莱因蓝 × 爱马仕橙',
    tag: '美术馆高饱和撞色',
    primary: '#194BFF',
    clash: '#FF5A1F',
    surface: '#F1F4FF',
  },
  {
    id: 'mint_magenta',
    name: '赛博薄荷 × 霓虹洋红',
    tag: '先锋潮流极客撞色',
    primary: '#009872',
    clash: '#E11D74',
    surface: '#EFFBF7',
  },
  {
    id: 'matcha_amber',
    name: '森林抹茶 × 焦糖琥珀',
    tag: '日系杂志编辑画册',
    primary: '#1F6B48',
    clash: '#D97706',
    surface: '#F5F6EF',
  },
  {
    id: 'violet_lime',
    name: '电光鸢尾 × 酸性柠檬',
    tag: '高张力创意先锋',
    primary: '#6D28D9',
    clash: '#84CC16',
    surface: '#F4F1FE',
  },
  {
    id: 'crimson_gold',
    name: '策展绯红 × 曜石暖金',
    tag: '电影海报犀利对比',
    primary: '#C41E3A',
    clash: '#D97706',
    surface: '#FBF3F4',
  },
];

const PAGE_TITLES: Record<SettingsSubPage, string> = {
  root: '设置',
  profile: '我的信息',
  school: '校园教务 · 岱宗盒子',
  api: '内置 AI 接口',
  dsh: '电脑 DSH 连接',
  preferences: '对话与投递偏好',
  theme: '外观与撞色主题',
  notifications: '到期提醒',
  backup: '本地备份与恢复',
  update: '检查更新',
};

export function SettingsSheet({
  open,
  initialPage = 'root',
  onClose,
  settings,
  bridgeStatus,
  directTunnelActive,
  itemsCount,
  isSyncingSchool,
  onSyncSchoolNow,
  onSaveSettings,
  onSetTheme,
  onSetPalette,
  onExportBackup,
  onImportBackup,
  availableUpdate = null,
  onUpdateInfoChange,
}: SettingsSheetProps) {
  const [page, setPage] = useState<SettingsSubPage>('root');
  const [currentVersion, setCurrentVersion] = useState<string>(() =>
    normalizeVersion(typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.5.0')
  );
  const [updatePrefs, setUpdatePrefs] = useState<UpdatePreferences>(() => loadUpdatePreferences());
  const [updateInfo, setUpdateInfo] = useState<ReleaseUpdateInfo | null>(availableUpdate);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [downloadingUpdate, setDownloadingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgress | null>(null);
  const [downloadedApkPath, setDownloadedApkPath] = useState<string | null>(null);
  const [needsInstallPerm, setNeedsInstallPerm] = useState(false);
  const [updateFeedback, setUpdateFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  useEffect(() => {
    if (availableUpdate) {
      setUpdateInfo(availableUpdate);
    }
  }, [availableUpdate]);

  useEffect(() => {
    if (!open) return;
    void getNativeAppVersion().then((v) => setCurrentVersion(normalizeVersion(v.versionName)));
    setUpdatePrefs(loadUpdatePreferences());
  }, [open]);

  useEffect(() => {
    if (!downloadingUpdate) return;
    return subscribeApkDownloadProgress((p) => {
      setDownloadProgress(p);
    });
  }, [downloadingUpdate]);

  const handleCheckUpdateNow = async () => {
    setCheckingUpdate(true);
    setUpdateFeedback(null);
    setNeedsInstallPerm(false);
    try {
      const info = await checkForAppUpdate();
      setUpdateInfo(info);
      setCurrentVersion(info.currentVersion);
      onUpdateInfoChange?.(info.hasUpdate ? info : null);
      if (info.hasUpdate) {
        setUpdateFeedback({
          ok: true,
          message: `发现新版本 v${info.latestVersion}（当前 v${info.currentVersion}）`,
        });
      } else {
        setUpdateFeedback({
          ok: true,
          message: `当前已是最新版本 v${info.currentVersion}`,
        });
      }
    } catch (err) {
      setUpdateFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadAndInstall = async () => {
    if (!updateInfo?.apkUrl) {
      void openExternalBrowserUrl(updateInfo?.releaseUrl || GITHUB_RELEASES_PAGE);
      return;
    }
    const candidates = resolveDownloadCandidates(updateInfo.apkUrl, updatePrefs);
    const primaryUrl = candidates[0]?.url || resolveDownloadUrl(updateInfo.apkUrl, updatePrefs);
    if (!isNativeAndroidPlatform()) {
      void openExternalBrowserUrl(primaryUrl);
      return;
    }
    setDownloadingUpdate(true);
    setDownloadProgress({ percent: 0, downloadedBytes: 0, totalBytes: updateInfo.apkSizeBytes });
    setUpdateFeedback(null);
    setNeedsInstallPerm(false);
    try {
      let lastErr = '';
      let succeeded = false;
      for (let i = 0; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        if (!candidate) continue;
        setDownloadProgress({ percent: 0, downloadedBytes: 0, totalBytes: updateInfo.apkSizeBytes });
        setUpdateFeedback({
          ok: true,
          message:
            i === 0
              ? `正在通过「${candidate.label}」下载安装包…`
              : `上一线路不可用，正在自动切换至「${candidate.label}」(${i + 1}/${candidates.length})…`,
        });
        try {
          const res = await downloadAndInstallApkNative(candidate.url, updateInfo.latestVersion);
          if (res.filePath) setDownloadedApkPath(res.filePath);
          if (res.needsPermission) {
            setNeedsInstallPerm(true);
            setUpdateFeedback({
              ok: false,
              message: '安装包已下载完成，请先允许「Task」安装未知应用，返回后点「立即安装」即可',
            });
          } else {
            setUpdateFeedback({
              ok: true,
              message: `已通过「${candidate.label}」下载完成，正在拉起系统安装界面（覆盖安装不丢数据）`,
            });
          }
          succeeded = true;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }
      if (!succeeded) {
        setUpdateFeedback({
          ok: false,
          message: `全部 ${candidates.length} 条下载线路均失败（${lastErr || '网络异常'}），请点下方按钮用浏览器下载`,
        });
      }
    } finally {
      setDownloadingUpdate(false);
    }
  };

  const handleInstallCachedApk = async () => {
    if (!downloadedApkPath) return;
    setUpdateFeedback(null);
    try {
      const res = await installDownloadedApkNative(downloadedApkPath);
      if (res.needsPermission) {
        setNeedsInstallPerm(true);
        setUpdateFeedback({
          ok: false,
          message: '系统仍未开启「允许安装未知应用」，请先点左侧按钮前往开启',
        });
      } else {
        setNeedsInstallPerm(false);
        setUpdateFeedback({ ok: true, message: '正在拉起系统安装界面…' });
      }
    } catch (err) {
      setUpdateFeedback({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const updatePrefField = (patch: Partial<UpdatePreferences>) => {
    const next = { ...updatePrefs, ...patch };
    setUpdatePrefs(next);
    saveUpdatePreferences(next);
  };
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showApiKey, setShowApiKey] = useState(false);
  const [showGithubToken, setShowGithubToken] = useState(false);
  const [showHttpToken, setShowHttpToken] = useState(false);
  const [pairJson, setPairJson] = useState('');
  const [pairNotice, setPairNotice] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [testingApi, setTestingApi] = useState(false);
  const [apiTestResult, setApiTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [backupInput, setBackupInput] = useState('');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [notifDiag, setNotifDiag] = useState<NotificationDiagnostics | null>(null);
  const [notifFeedback, setNotifFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [sendingTestNotif, setSendingTestNotif] = useState(false);
  const [sendingInstantNotif, setSendingInstantNotif] = useState(false);
  const [systemClockText, setSystemClockText] = useState<string>('');
  const [schoolStatus, setSchoolStatus] = useState<SchoolStatusSnapshot | null>(null);
  const [loadingSchoolStatus, setLoadingSchoolStatus] = useState(false);
  const [schoolUsername, setSchoolUsername] = useState('');
  const [schoolPassword, setSchoolPassword] = useState('');
  const [schoolLoggingIn, setSchoolLoggingIn] = useState(false);
  const [schoolMfaCode, setSchoolMfaCode] = useState('');
  const [schoolSubmittingMfa, setSchoolSubmittingMfa] = useState(false);
  const [schoolFeedback, setSchoolFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  const prevOpenRef = useRef(false);

  const refreshSchoolStatusNow = async () => {
    setLoadingSchoolStatus(true);
    try {
      const status = await fetchSchoolStatus(draft.mailbox);
      setSchoolStatus(status);
    } finally {
      setLoadingSchoolStatus(false);
    }
  };

  useEffect(() => {
    if (!open || page !== 'school') return;
    if (!schoolUsername && draft.userProfile?.studentId) {
      setSchoolUsername(draft.userProfile.studentId);
    }
    void refreshSchoolStatusNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, page]);

  useEffect(() => {
    if (!open || page !== 'notifications') return;
    let alive = true;
    let offsetMs = 0;
    const formatClock = (ms: number) =>
      new Date(ms).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });

    void getNotificationDiagnostics().then((d) => {
      if (alive) setNotifDiag(d);
    });
    void getSystemClockSnapshot().then((snap) => {
      if (!alive) return;
      offsetMs = snap.nowMs - Date.now();
      setSystemClockText(`${formatClock(snap.nowMs)} (${snap.timeZone})`);
    });

    const timer = window.setInterval(() => {
      if (alive) {
        setSystemClockText((prev) => {
          const tzPart = prev.includes('(') ? prev.slice(prev.indexOf('(')) : '';
          return tzPart ? `${formatClock(Date.now() + offsetMs)} ${tzPart}` : formatClock(Date.now() + offsetMs);
        });
      }
    }, 1000);

    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open, page, settings.notifications]);

  // Only reset active sub-page & notices when transitioning closed -> open.
  // Prevents saving a toggle inside a sub-page from kicking the user back to root!
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setDraft(settings);
      setPage(initialPage);
      setPairNotice(null);
      setSaveNotice(null);
      setBackupNotice(null);
      setApiTestResult(null);
    }
    prevOpenRef.current = open;
  }, [open, initialPage, settings]);

  // Keep draft synced when settings hydrate in background while closed
  useEffect(() => {
    if (!open) {
      setDraft(settings);
    }
  }, [open, settings]);

  const osDark =
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

  const hasSavedApi = Boolean(settings.api.apiKey.trim());
  const isOnline = Boolean(bridgeStatus?.online);
  const activeTunnelUrl = getActiveDirectTunnelUrl();

  const apiSubtitle = hasSavedApi
    ? `${settings.api.model || '已配置'} · ${extractHostLabel(settings.api.baseUrl)}`
    : '未配置 API Key · 点此填入';

  const dshSubtitle = isOnline
    ? directTunnelActive
      ? '直连在线 · 实时无冷却通道'
      : `${bridgeStatus?.hostname ?? 'Windows 电脑'} · 云端在线`
    : settings.mailbox.gistId || settings.mailbox.baseUrl
      ? '已配对 · 当前离线（自动排队）'
      : '尚未配对电脑端';

  const activePaletteId: ColorPaletteId = settings.palette ?? 'classic';
  const activePaletteMeta =
    COLOR_PALETTES.find((p) => p.id === activePaletteId) ?? COLOR_PALETTES[0]!;
  const modeLabel =
    settings.theme === 'system'
      ? `自动（${osDark ? '深色' : '浅色'}）`
      : settings.theme === 'light'
        ? '浅色'
        : '深色';
  const themeSubtitle = `${modeLabel} · ${activePaletteMeta.name}`;

  const notifSubtitle = settings.notifications.enabled
    ? `已开启 · ${settings.notifications.leadMinutesBefore.length} 个提醒节点`
    : '已关闭本地到期推送';

  const prefEngineLabel =
    settings.api.defaultIntakeEngine === 'dsh' ? '默认电脑 DSH' : '默认内置 API';
  const prefPermLabel =
    (settings.preferences?.defaultDshPermission ?? 'full') === 'full'
      ? '全权限执行'
      : '受限安全区';
  const prefSubtitle = `${prefEngineLabel} · ${prefPermLabel}`;

  const profileName = settings.userProfile?.name?.trim() || '';
  const profileSid = settings.userProfile?.studentId?.trim() || '';
  const profileSubtitle =
    profileName || profileSid
      ? [profileName, profileSid].filter(Boolean).join(' · ')
      : '未填写 · 供内置 DS 查询我的安排';

  const schoolSubtitle = settings.school?.lastSyncSummary
    ? settings.school.lastSyncSummary
    : settings.school?.enabled
      ? '已启用 · 经电脑桥接低耗电同步'
      : '经电脑岱宗盒子查询课表、考试与思源作业';

  const handleSaveDraft = () => {
    onSaveSettings(draft);
    setSaveNotice('已保存并立即生效');
    window.setTimeout(() => setSaveNotice(null), 2400);
  };

  const handleImportPair = () => {
    try {
      const parsed = JSON.parse(pairJson.trim()) as {
        mode?: 'http' | 'gist';
        mailboxUrl?: string;
        token?: string;
        gistId?: string;
        githubToken?: string;
      };
      if (parsed.gistId || parsed.mailboxUrl || parsed.token || parsed.githubToken) {
        const nextMode: 'http' | 'gist' =
          parsed.mode === 'gist' || Boolean(parsed.gistId) ? 'gist' : 'http';
        const next: AppSettings = {
          ...draft,
          mailbox: {
            ...draft.mailbox,
            mode: nextMode,
            baseUrl: parsed.mailboxUrl ?? draft.mailbox.baseUrl,
            token: parsed.token ?? draft.mailbox.token,
            gistId: parsed.gistId ?? draft.mailbox.gistId,
            githubToken: parsed.githubToken ?? draft.mailbox.githubToken,
          },
        };
        setDraft(next);
        onSaveSettings(next);
        setPairJson('');
        setPairNotice('配对信息已导入并生效');
      } else {
        setPairNotice('JSON 中未找到有效的 Gist ID 或信箱地址');
      }
    } catch {
      setPairNotice('配对 JSON 格式不正确，请完整复制整行');
    }
  };

  const handleTestApi = async () => {
    setTestingApi(true);
    setApiTestResult(null);
    try {
      const res = await testApiConnection(draft.api);
      setApiTestResult(
        res.ok
          ? { ok: true, message: `连通正常 · ${res.model} · ${res.latencyMs}ms` }
          : { ok: false, message: res.error || '连接失败' }
      );
    } finally {
      setTestingApi(false);
    }
  };

  const handleToggleLeadMinutes = (minutes: number) => {
    const exists = draft.notifications.leadMinutesBefore.includes(minutes);
    const nextList = exists
      ? draft.notifications.leadMinutesBefore.filter((m) => m !== minutes)
      : [...draft.notifications.leadMinutesBefore, minutes].sort((a, b) => b - a);
    const next: AppSettings = {
      ...draft,
      notifications: { ...draft.notifications, leadMinutesBefore: nextList },
    };
    setDraft(next);
    onSaveSettings(next);
  };

  const handleCopyBackup = async () => {
    const json = onExportBackup();
    try {
      await navigator.clipboard?.writeText(json);
      setBackupNotice(`已复制 ${itemsCount} 条事项的 JSON 备份`);
    } catch {
      setBackupInput(json);
      setBackupNotice('已生成备份内容在下方文本框中，可长按复制');
    }
  };

  const handleDownloadBackup = () => {
    const json = onExportBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shixiang-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice(`已导出 ${itemsCount} 条事项备份文件`);
  };

  const handleRestoreBackup = () => {
    if (!backupInput.trim()) return;
    try {
      const res = onImportBackup(backupInput.trim());
      setBackupInput('');
      setBackupNotice(`已安全合并导入 ${res.addedItems} 条新事项（原数据未覆盖）`);
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : '备份 JSON 解析失败');
    }
  };

  const backButton =
    page !== 'root' ? (
      <button
        type="button"
        className="m3-back-btn"
        aria-label="返回设置主页"
        onClick={() => {
          setPage('root');
          setSaveNotice(null);
        }}
      >
        <ArrowLeft size={20} strokeWidth={2.2} />
      </button>
    ) : undefined;

  return (
    <SheetDialog open={open} onClose={onClose} title={PAGE_TITLES[page]} leadingAction={backButton}>
      {/* ==================== LEVEL 1: GOOGLE PIXEL M3 SETTINGS ==================== */}
      {page === 'root' && (
        <div className="m3-sheet-stack">
          {/* Quick 1-Tap Appearance Strip (Removed from Home Header to keep Home ultra-clean) */}
          <div className="m3-segmented">
            <button
              type="button"
              className={`m3-seg-btn ${settings.theme === 'light' ? 'active' : ''}`}
              onClick={() => onSetTheme('light')}
            >
              <Sun size={14} />
              <span>浅色</span>
            </button>
            <button
              type="button"
              className={`m3-seg-btn ${settings.theme === 'dark' ? 'active' : ''}`}
              onClick={() => onSetTheme('dark')}
            >
              <Moon size={14} />
              <span>深色</span>
            </button>
            <button
              type="button"
              className={`m3-seg-btn ${settings.theme === 'system' ? 'active' : ''}`}
              onClick={() => onSetTheme('system')}
            >
              <Palette size={14} />
              <span>跟随系统</span>
            </button>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">个人与校园</div>
            <div className="m3-list-group">
              <button type="button" className="m3-setting-row" onClick={() => setPage('profile')}>
                <span className="m3-tonal-icon tone-indigo">
                  <User size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">我的信息</span>
                  <span className="m3-setting-sub">{profileSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>

              <button type="button" className="m3-setting-row" onClick={() => setPage('school')}>
                <span className="m3-tonal-icon tone-green">
                  <GraduationCap size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">校园教务（岱宗盒子）</span>
                  <span className="m3-setting-sub">{schoolSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">AI 与电脑互联</div>
            <div className="m3-list-group">
              <button type="button" className="m3-setting-row" onClick={() => setPage('api')}>
                <span className="m3-tonal-icon tone-blue">
                  <Cpu size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">内置 AI 接口</span>
                  <span className="m3-setting-sub">{apiSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>

              <button type="button" className="m3-setting-row" onClick={() => setPage('dsh')}>
                <span className="m3-tonal-icon tone-green">
                  <Laptop size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">电脑 DSH 连接</span>
                  <span className={`m3-setting-sub ${isOnline ? 'online' : ''}`}>{dshSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>

              <button
                type="button"
                className="m3-setting-row"
                onClick={() => setPage('preferences')}
              >
                <span className="m3-tonal-icon tone-indigo">
                  <SlidersHorizontal size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">对话与投递偏好</span>
                  <span className="m3-setting-sub">{prefSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">通知与外观创意</div>
            <div className="m3-list-group">
              <button
                type="button"
                className="m3-setting-row"
                onClick={() => setPage('notifications')}
              >
                <span className="m3-tonal-icon tone-amber">
                  <Bell size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">到期提醒</span>
                  <span className="m3-setting-sub">{notifSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>

              <button type="button" className="m3-setting-row" onClick={() => setPage('theme')}>
                <span className="m3-tonal-icon tone-indigo">
                  <Palette size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">外观与撞色主题</span>
                  <span className="m3-setting-sub">{themeSubtitle}</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">数据与安全</div>
            <div className="m3-list-group">
              <button type="button" className="m3-setting-row" onClick={() => setPage('backup')}>
                <span className="m3-tonal-icon tone-teal">
                  <ShieldCheck size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">本地备份与恢复</span>
                  <span className="m3-setting-sub">本机已安全保存 {itemsCount} 条事项</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>

              <button type="button" className="m3-setting-row" onClick={() => setPage('update')}>
                <span className="m3-tonal-icon tone-blue">
                  <ArrowDownToLine size={18} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">
                    检查更新
                    {updateInfo?.hasUpdate && (
                      <span className="m3-update-pill">新版本 v{updateInfo.latestVersion}</span>
                    )}
                  </span>
                  <span className="m3-setting-sub">
                    {updateInfo?.hasUpdate
                      ? `当前 v${currentVersion} · 可升级至 v${updateInfo.latestVersion}`
                      : `当前版本 v${currentVersion} · GitHub Releases`}
                  </span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
            </div>
            <div className="m3-group-footer">
              所有事项、对话与配置均保存在本机 IndexedDB，覆盖更新 App 不会丢失任何数据。
            </div>
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: BUILT-IN AI API ==================== */}
      {page === 'api' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className={`m3-dsh-hero ${hasSavedApi ? 'online' : ''}`}>
            <div className="m3-dsh-hero-icon">
              <Cpu size={19} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="m3-dsh-hero-title">
                {hasSavedApi ? settings.api.model || 'API 已就绪' : '尚未配置 API Key'}
              </div>
              <div className="m3-dsh-hero-sub mono">
                {extractHostLabel(settings.api.baseUrl)} · {maskSecret(settings.api.apiKey)}
              </div>
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">常用模型预设</div>
            <div className="m3-quick-presets">
              {API_PRESETS.map((preset) => (
                <button
                  key={preset.model}
                  type="button"
                  className={`m3-tonal-chip ${draft.api.model === preset.model ? 'active' : ''}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      api: { ...draft.api, baseUrl: preset.baseUrl, model: preset.model },
                    })
                  }
                >
                  {draft.api.model === preset.model && <Check size={13} strokeWidth={2.6} />}
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="api-base">
                接口地址 (Base URL)
              </label>
              <input
                id="api-base"
                className="m3-input"
                placeholder="https://api.deepseek.com/v1"
                value={draft.api.baseUrl}
                onChange={(e) =>
                  setDraft({ ...draft, api: { ...draft.api, baseUrl: e.target.value } })
                }
              />
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="api-key">
                API Key
              </label>
              <div className="m3-secret-wrap">
                <input
                  id="api-key"
                  className="m3-input mono"
                  type={showApiKey ? 'text' : 'password'}
                  placeholder="sk-..."
                  value={draft.api.apiKey}
                  onChange={(e) =>
                    setDraft({ ...draft, api: { ...draft.api, apiKey: e.target.value } })
                  }
                />
                <button
                  type="button"
                  className="m3-eye-btn"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                >
                  {showApiKey ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="api-model">
                模型名称
              </label>
              <input
                id="api-model"
                className="m3-input"
                placeholder="deepseek-flash"
                value={draft.api.model}
                onChange={(e) =>
                  setDraft({ ...draft, api: { ...draft.api, model: e.target.value } })
                }
              />
            </div>
          </div>

          {apiTestResult && (
            <div className={`m3-inline-feedback ${apiTestResult.ok ? 'ok' : 'err'}`}>
              {apiTestResult.ok && <CheckCircle2 size={15} />}
              <span>{apiTestResult.message}</span>
            </div>
          )}
          {saveNotice && <div className="m3-inline-feedback ok">{saveNotice}</div>}

          <div className="m3-action-bar">
            <button
              type="button"
              className="m3-btn-tonal"
              style={{ flex: 1 }}
              disabled={testingApi}
              onClick={() => void handleTestApi()}
            >
              {testingApi ? <Loader2 size={15} className="spin" /> : <Zap size={15} />}
              测试连通
            </button>
            <button
              type="button"
              className="m3-btn-filled"
              style={{ flex: 1 }}
              onClick={handleSaveDraft}
            >
              保存更改
            </button>
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: PC DSH CONNECTION ==================== */}
      {page === 'dsh' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className={`m3-dsh-hero ${isOnline ? 'online' : ''}`}>
            <div className="m3-dsh-hero-icon">
              {directTunnelActive && isOnline ? <Wifi size={19} /> : <Laptop size={19} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="m3-dsh-hero-title">{dshSubtitle}</div>
              {activeTunnelUrl && (
                <div className="m3-dsh-hero-sub mono">
                  直连隧道：{extractHostLabel(activeTunnelUrl)}
                </div>
              )}
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">通道模式</div>
            <div className="m3-segmented">
              <button
                type="button"
                className={`m3-seg-btn ${draft.mailbox.mode === 'gist' ? 'active' : ''}`}
                onClick={() => setDraft({ ...draft, mailbox: { ...draft.mailbox, mode: 'gist' } })}
              >
                Gist + 自动直连
              </button>
              <button
                type="button"
                className={`m3-seg-btn ${draft.mailbox.mode === 'http' ? 'active' : ''}`}
                onClick={() => setDraft({ ...draft, mailbox: { ...draft.mailbox, mode: 'http' } })}
              >
                自定义 HTTP
              </button>
            </div>
          </div>

          <div className="m3-surface-card">
            {draft.mailbox.mode === 'gist' ? (
              <>
                <div className="m3-field-block">
                  <label className="m3-field-label" htmlFor="dsh-gist">
                    Private Gist ID
                  </label>
                  <input
                    id="dsh-gist"
                    className="m3-input mono"
                    placeholder="Private Gist ID"
                    value={draft.mailbox.gistId ?? ''}
                    onChange={(e) =>
                      setDraft({ ...draft, mailbox: { ...draft.mailbox, gistId: e.target.value } })
                    }
                  />
                </div>
                <div className="m3-field-block">
                  <label className="m3-field-label" htmlFor="dsh-gh-token">
                    GitHub Token
                  </label>
                  <div className="m3-secret-wrap">
                    <input
                      id="dsh-gh-token"
                      className="m3-input mono"
                      type={showGithubToken ? 'text' : 'password'}
                      placeholder="ghp_..."
                      value={draft.mailbox.githubToken ?? ''}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          mailbox: { ...draft.mailbox, githubToken: e.target.value },
                        })
                      }
                    />
                    <button
                      type="button"
                      className="m3-eye-btn"
                      onClick={() => setShowGithubToken((v) => !v)}
                      aria-label="切换显示 Token"
                    >
                      {showGithubToken ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="m3-field-block">
                  <label className="m3-field-label" htmlFor="dsh-http-url">
                    信箱地址
                  </label>
                  <input
                    id="dsh-http-url"
                    className="m3-input"
                    placeholder="https://..."
                    value={draft.mailbox.baseUrl}
                    onChange={(e) =>
                      setDraft({ ...draft, mailbox: { ...draft.mailbox, baseUrl: e.target.value } })
                    }
                  />
                </div>
                <div className="m3-field-block">
                  <label className="m3-field-label" htmlFor="dsh-http-token">
                    配对 Token
                  </label>
                  <div className="m3-secret-wrap">
                    <input
                      id="dsh-http-token"
                      className="m3-input mono"
                      type={showHttpToken ? 'text' : 'password'}
                      placeholder="配对 Token"
                      value={draft.mailbox.token}
                      onChange={(e) =>
                        setDraft({ ...draft, mailbox: { ...draft.mailbox, token: e.target.value } })
                      }
                    />
                    <button
                      type="button"
                      className="m3-eye-btn"
                      onClick={() => setShowHttpToken((v) => !v)}
                      aria-label="切换显示 Token"
                    >
                      {showHttpToken ? <EyeOff size={17} /> : <Eye size={17} />}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="dsh-pair-json">
                一键导入电脑配对 JSON
              </label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="dsh-pair-json"
                  className="m3-input"
                  style={{ flex: 1 }}
                  placeholder="粘贴电脑「查看手机配对码.bat」输出的 JSON"
                  value={pairJson}
                  onChange={(e) => setPairJson(e.target.value)}
                />
                <button type="button" className="m3-btn-tonal compact" onClick={handleImportPair}>
                  导入
                </button>
              </div>
              {pairNotice && <div className="m3-inline-feedback ok">{pairNotice}</div>}
            </div>
          </div>

          {saveNotice && <div className="m3-inline-feedback ok">{saveNotice}</div>}
          <button type="button" className="m3-btn-filled" onClick={handleSaveDraft}>
            保存连接配置
          </button>
        </div>
      )}

      {/* ==================== LEVEL 2: CHAT & INTAKE PREFERENCES ==================== */}
      {page === 'preferences' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-sub-block">
            <div className="m3-group-caption">默认投递整理引擎</div>
            <div className="m3-segmented">
              <button
                type="button"
                className={`m3-seg-btn ${draft.api.defaultIntakeEngine === 'api' ? 'active' : ''}`}
                onClick={() => {
                  const next: AppSettings = {
                    ...draft,
                    api: { ...draft.api, defaultIntakeEngine: 'api' },
                  };
                  setDraft(next);
                  onSaveSettings(next);
                }}
              >
                内置 API（秒整理）
              </button>
              <button
                type="button"
                className={`m3-seg-btn ${draft.api.defaultIntakeEngine === 'dsh' ? 'active' : ''}`}
                onClick={() => {
                  const next: AppSettings = {
                    ...draft,
                    api: { ...draft.api, defaultIntakeEngine: 'dsh' },
                  };
                  setDraft(next);
                  onSaveSettings(next);
                }}
              >
                电脑 DSH 整理
              </button>
            </div>
            <div className="m3-group-footer">
              投递页面会自动沿用此默认选项，需要时仍可单次轻点切换。
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">AI 与双节点规则</div>
            <div className="m3-list-group">
              <div className="m3-setting-row">
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">双时间自动拆为「开始日程 + 截止待办」</span>
                  <span className="m3-setting-sub">
                    投递同时含明确开始与截止时间的事项时，自动生成关联的开始日程与截止待办
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.preferences?.splitDualTimeItems ?? true}
                  className={`m3-switch ${
                    (draft.preferences?.splitDualTimeItems ?? true) ? 'on' : ''
                  }`}
                  onClick={() => {
                    const curr = draft.preferences?.splitDualTimeItems ?? true;
                    const next: AppSettings = {
                      ...draft,
                      preferences: {
                        ...draft.preferences,
                        chatIncludeTaskContext:
                          draft.preferences?.chatIncludeTaskContext ?? true,
                        defaultDshPermission:
                          draft.preferences?.defaultDshPermission ?? 'full',
                        splitDualTimeItems: !curr,
                      },
                    };
                    setDraft(next);
                    onSaveSettings(next);
                  }}
                >
                  <span className="m3-switch-thumb">
                    {(draft.preferences?.splitDualTimeItems ?? true) && (
                      <Check size={12} strokeWidth={3} />
                    )}
                  </span>
                </button>
              </div>

              <div className="m3-setting-row">
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">内置 DS 自动关联当前事项</span>
                  <span className="m3-setting-sub">
                    开启后，内置 DS 能直接看到你的日程与待办并帮你排优先级
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.preferences?.chatIncludeTaskContext ?? true}
                  className={`m3-switch ${
                    (draft.preferences?.chatIncludeTaskContext ?? true) ? 'on' : ''
                  }`}
                  onClick={() => {
                    const curr = draft.preferences?.chatIncludeTaskContext ?? true;
                    const next: AppSettings = {
                      ...draft,
                      preferences: {
                        ...draft.preferences,
                        defaultDshPermission:
                          draft.preferences?.defaultDshPermission ?? 'full',
                        chatIncludeTaskContext: !curr,
                      },
                    };
                    setDraft(next);
                    onSaveSettings(next);
                  }}
                >
                  <span className="m3-switch-thumb">
                    {(draft.preferences?.chatIncludeTaskContext ?? true) && (
                      <Check size={12} strokeWidth={3} />
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">电脑 DSH 默认执行权限</div>
            <div className="m3-segmented">
              <button
                type="button"
                className={`m3-seg-btn ${
                  (draft.preferences?.defaultDshPermission ?? 'full') === 'full' ? 'active' : ''
                }`}
                onClick={() => {
                  const next: AppSettings = {
                    ...draft,
                    preferences: {
                      ...draft.preferences,
                      chatIncludeTaskContext: draft.preferences?.chatIncludeTaskContext ?? true,
                      defaultDshPermission: 'full',
                    },
                  };
                  setDraft(next);
                  onSaveSettings(next);
                }}
              >
                放开全权限（推荐）
              </button>
              <button
                type="button"
                className={`m3-seg-btn ${
                  draft.preferences?.defaultDshPermission === 'restricted' ? 'active' : ''
                }`}
                onClick={() => {
                  const next: AppSettings = {
                    ...draft,
                    preferences: {
                      ...draft.preferences,
                      chatIncludeTaskContext: draft.preferences?.chatIncludeTaskContext ?? true,
                      defaultDshPermission: 'restricted',
                    },
                  };
                  setDraft(next);
                  onSaveSettings(next);
                }}
              >
                受限安全工作区
              </button>
            </div>
            <div className="m3-group-footer">
              全权限模式下，电脑版 DSH 可直接联网打开网页、读写本地文件与执行操作，无需反复确认；内置 DS 也已开启实时联网与直接操作事项能力。
            </div>
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: THEME & CLASH PALETTE ==================== */}
      {page === 'theme' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-sub-block">
            <div className="m3-group-caption">高级撞色主题配色（深/浅色双精调 · 实时同步提醒弹窗）</div>
            <div className="m3-palette-grid">
              {COLOR_PALETTES.map((pal) => {
                const selected = activePaletteId === pal.id;
                return (
                  <button
                    key={pal.id}
                    type="button"
                    className={`m3-palette-card ${selected ? 'is-selected' : ''}`}
                    onClick={() => {
                      onSetPalette(pal.id);
                      setDraft((d) => ({ ...d, palette: pal.id }));
                    }}
                  >
                    <div
                      className="m3-palette-preview"
                      style={{
                        background: `linear-gradient(135deg, ${pal.primary} 0%, ${pal.primary} 56%, ${pal.clash} 56.5%, ${pal.clash} 100%)`,
                      }}
                    >
                      <span
                        className="m3-palette-orb"
                        style={{ backgroundColor: pal.surface }}
                      >
                        <span
                          className="m3-palette-orb-dot"
                          style={{ backgroundColor: pal.clash }}
                        />
                      </span>
                      {selected && (
                        <span className="m3-palette-check">
                          <Check size={12} strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div className="m3-palette-meta">
                      <span className="m3-palette-name">{pal.name}</span>
                      <span className="m3-palette-tag">{pal.tag}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="m3-sub-block">
            <div className="m3-group-caption">明暗背景模式</div>
            <div className="m3-list-group">
              {(
                [
                  {
                    id: 'system',
                    title: '跟随系统',
                    sub: `自动适配手机主题（当前为${osDark ? '深色' : '浅色'}）`,
                  },
                  {
                    id: 'light',
                    title: '浅色模式',
                    sub: '通透浅色画布 + 撞色高级对比',
                  },
                  {
                    id: 'dark',
                    title: '深色模式',
                    sub: '柔和深炭暗幕 + 霓虹微光层次',
                  },
                ] as const
              ).map((opt) => {
                const active = settings.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`m3-setting-row ${active ? 'is-selected' : ''}`}
                    onClick={() => {
                      onSetTheme(opt.id);
                      setDraft((d) => ({ ...d, theme: opt.id }));
                    }}
                  >
                    <div className="m3-setting-copy">
                      <span className="m3-setting-title">{opt.title}</span>
                      <span className="m3-setting-sub">{opt.sub}</span>
                    </div>
                    <span className={`m3-radio ${active ? 'checked' : ''}`}>
                      {active && <span className="m3-radio-dot" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: NOTIFICATIONS ==================== */}
      {page === 'notifications' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          {/* Live Android Notification Readiness Card */}
          <div
            className={`m3-dsh-hero ${
              notifDiag?.native && notifDiag.notificationsEnabled && notifDiag.canScheduleExactAlarms
                ? 'online'
                : ''
            }`}
          >
            <div className="m3-dsh-hero-icon">
              <Bell size={19} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="m3-dsh-hero-title">
                {!notifDiag?.native
                  ? 'Android 原生精准提醒'
                  : notifDiag.notificationsEnabled
                    ? notifDiag.canScheduleExactAlarms
                      ? `提醒通道已就绪 · 已排程 ${notifDiag.pendingCount} 条`
                      : '通知已开，请授权精确闹钟防延迟'
                    : '系统通知权限未开启'}
              </div>
              <div className="m3-dsh-hero-sub">
                {!notifDiag?.native
                  ? '在 Android 手机端安装后自动启用底部弹窗与高优先级通知'
                  : `系统时钟 ${systemClockText || '同步中…'} · 底部弹窗${
                      notifDiag.canDrawOverlays ? '已全场景就绪' : '（未开悬浮窗仅前台/锁屏弹出）'
                    }`}
              </div>
            </div>
          </div>

          <div className="m3-list-group">
            <div className="m3-setting-row">
              <div className="m3-setting-copy">
                <span className="m3-setting-title">启用本地到期提醒</span>
                <span className="m3-setting-sub">在重要任务和日程到来前弹出横幅并响铃</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.notifications.enabled}
                className={`m3-switch ${draft.notifications.enabled ? 'on' : ''}`}
                onClick={() => {
                  const next: AppSettings = {
                    ...draft,
                    notifications: {
                      ...draft.notifications,
                      enabled: !draft.notifications.enabled,
                    },
                  };
                  setDraft(next);
                  onSaveSettings(next);
                }}
              >
                <span className="m3-switch-thumb">
                  {draft.notifications.enabled && <Check size={12} strokeWidth={3} />}
                </span>
              </button>
            </div>
          </div>

          {draft.notifications.enabled && (
            <div className="m3-sub-block">
              <div className="m3-group-caption">提醒时机（可多选，修改后自动重排）</div>
              <div className="m3-list-group">
                {LEAD_TIME_OPTIONS.map((opt) => {
                  const selected = draft.notifications.leadMinutesBefore.includes(opt.minutes);
                  return (
                    <button
                      key={opt.minutes}
                      type="button"
                      className="m3-setting-row"
                      onClick={() => handleToggleLeadMinutes(opt.minutes)}
                    >
                      <span className="m3-setting-title" style={{ flex: 1 }}>
                        {opt.label}
                      </span>
                      <span className={`m3-check-box ${selected ? 'checked' : ''}`}>
                        {selected && <Check size={13} strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {notifFeedback && (
            <div className={`m3-inline-feedback ${notifFeedback.ok ? 'ok' : 'warn'}`}>
              <span>{notifFeedback.message}</span>
            </div>
          )}

          {/* 1-Tap Verification & System Permission Shortcuts */}
          <div className="m3-sub-block">
            <div className="m3-group-caption">弹窗测试与系统权限</div>
            <button
              type="button"
              className="m3-btn-filled"
              disabled={sendingInstantNotif}
              onClick={async () => {
                setSendingInstantNotif(true);
                setNotifFeedback(null);
                try {
                  const res = await sendInstantTestNotification();
                  setNotifFeedback(res);
                  const fresh = await getNotificationDiagnostics();
                  setNotifDiag(fresh);
                } finally {
                  setSendingInstantNotif(false);
                }
              }}
            >
              {sendingInstantNotif ? <Loader2 size={15} className="spin" /> : <Zap size={15} />}
              立即测试弹窗（通知 + 底部弹窗）
            </button>

            <button
              type="button"
              className="m3-btn-tonal"
              disabled={sendingTestNotif}
              onClick={async () => {
                setSendingTestNotif(true);
                setNotifFeedback(null);
                try {
                  const res = await sendTestNotificationNow();
                  setNotifFeedback(res);
                  const fresh = await getNotificationDiagnostics();
                  setNotifDiag(fresh);
                } finally {
                  setSendingTestNotif(false);
                }
              }}
            >
              {sendingTestNotif ? <Loader2 size={15} className="spin" /> : <Bell size={15} />}
              5 秒精准闹钟测试
            </button>

            <button
              type="button"
              className="m3-btn-tonal"
              onClick={() => void openSystemOverlaySettings()}
            >
              <ShieldCheck size={15} />
              {notifDiag?.canDrawOverlays
                ? '软件外底部弹窗（已授权）'
                : '开启软件外底部弹窗权限'}
            </button>

            <div className="m3-action-bar">
              <button
                type="button"
                className="m3-btn-tonal compact"
                style={{ flex: 1 }}
                onClick={() => void openSystemNotificationSettings()}
              >
                通知与横幅设置
              </button>
              <button
                type="button"
                className="m3-btn-tonal compact"
                style={{ flex: 1 }}
                onClick={() => void openSystemExactAlarmSettings()}
              >
                精确闹钟权限
              </button>
            </div>
            <div className="m3-group-footer">
              开启「悬浮窗（显示在其他应用上层）」后，即使你在刷别的 App，到点也会从屏幕底部丝滑弹出提醒卡片；若手机开启了激进省电策略，建议同时开启允许后台自启动。
            </div>
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: LOCAL BACKUP ==================== */}
      {page === 'backup' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-sub-block">
            <div className="m3-group-caption">导出备份（共 {itemsCount} 条事项，不含密钥）</div>
            <div className="m3-list-group">
              <button
                type="button"
                className="m3-setting-row"
                onClick={() => void handleCopyBackup()}
              >
                <span className="m3-tonal-icon tone-blue">
                  <Copy size={17} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">复制 JSON 备份到剪贴板</span>
                  <span className="m3-setting-sub">方便粘贴到备忘录或微信收藏</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
              <button type="button" className="m3-setting-row" onClick={handleDownloadBackup}>
                <span className="m3-tonal-icon tone-green">
                  <Download size={17} />
                </span>
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">导出为 .json 备份文件</span>
                  <span className="m3-setting-sub">保存到手机下载目录随时迁移</span>
                </div>
                <ChevronRight size={18} className="m3-chevron" />
              </button>
            </div>
          </div>

          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="backup-restore">
                安全合并恢复（绝不覆盖现有事项）
              </label>
              <textarea
                id="backup-restore"
                className="m3-textarea"
                style={{ minHeight: 86 }}
                placeholder="粘贴备份 JSON 内容到这里…"
                value={backupInput}
                onChange={(e) => setBackupInput(e.target.value)}
              />
            </div>
            <button
              type="button"
              className="m3-btn-tonal"
              disabled={!backupInput.trim()}
              onClick={handleRestoreBackup}
            >
              <Upload size={16} />
              安全合并导入
            </button>
          </div>

          {backupNotice && <div className="m3-inline-feedback ok">{backupNotice}</div>}
        </div>
      )}

      {/* ==================== LEVEL 2: CHECK APP UPDATE ==================== */}
      {page === 'update' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className={`m3-dsh-hero ${updateInfo?.hasUpdate ? 'online' : ''}`}>
            <div className="m3-dsh-hero-icon">
              {updateInfo?.hasUpdate ? <Sparkles size={19} /> : <CheckCircle2 size={19} />}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="m3-dsh-hero-title">
                {updateInfo?.hasUpdate
                  ? `发现新版本 v${updateInfo.latestVersion}`
                  : `Task v${currentVersion}`}
              </div>
              <div className="m3-dsh-hero-sub mono">
                {updateInfo
                  ? updateInfo.hasUpdate
                    ? `当前 v${currentVersion} → 最新 v${updateInfo.latestVersion}${
                        updateInfo.apkSizeBytes ? ` · ${formatBytes(updateInfo.apkSizeBytes)}` : ''
                      }`
                    : `已是最新版本 · 上次检查 ${new Date(updateInfo.checkedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                  : '对接 GitHub Releases（leike70/Task）自动检测'}
              </div>
            </div>
          </div>

          <div className="m3-action-bar">
            <button
              type="button"
              className={updateInfo?.hasUpdate ? 'm3-btn-tonal' : 'm3-btn-filled'}
              style={{ flex: 1 }}
              disabled={checkingUpdate || downloadingUpdate}
              onClick={() => void handleCheckUpdateNow()}
            >
              {checkingUpdate ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <RefreshCw size={15} />
              )}
              {checkingUpdate ? '正在检查…' : '立即检查更新'}
            </button>

            {updateInfo?.hasUpdate && (
              <button
                type="button"
                className="m3-btn-filled"
                style={{ flex: 1.25 }}
                disabled={downloadingUpdate}
                onClick={() => void handleDownloadAndInstall()}
              >
                {downloadingUpdate ? (
                  <Loader2 size={15} className="spin" />
                ) : (
                  <Download size={15} />
                )}
                {downloadingUpdate
                  ? downloadProgress && downloadProgress.percent >= 0
                    ? `下载中 ${downloadProgress.percent}%`
                    : '正在下载…'
                  : '立即下载更新'}
              </button>
            )}
          </div>

          {downloadingUpdate && downloadProgress && (
            <div className="m3-update-progress-card">
              <div className="m3-update-progress-head">
                <span>正在下载 Task v{updateInfo?.latestVersion}</span>
                <span className="mono">
                  {downloadProgress.percent >= 0 ? `${downloadProgress.percent}%` : ''}
                  {downloadProgress.downloadedBytes > 0
                    ? ` · ${formatBytes(downloadProgress.downloadedBytes)}${
                        downloadProgress.totalBytes > 0
                          ? ` / ${formatBytes(downloadProgress.totalBytes)}`
                          : ''
                      }`
                    : ''}
                </span>
              </div>
              <div className="m3-update-progress-track">
                <div
                  className="m3-update-progress-bar"
                  style={{
                    width: `${
                      downloadProgress.percent >= 0
                        ? Math.max(4, Math.min(100, downloadProgress.percent))
                        : 35
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          {needsInstallPerm && (
            <div className="m3-action-bar">
              <button
                type="button"
                className="m3-btn-filled"
                style={{ flex: 1 }}
                onClick={() => void openInstallUnknownAppsSettings()}
              >
                开启安装未知应用权限
              </button>
              {downloadedApkPath && (
                <button
                  type="button"
                  className="m3-btn-tonal"
                  style={{ flex: 1 }}
                  onClick={() => void handleInstallCachedApk()}
                >
                  已开启 · 立即安装
                </button>
              )}
            </div>
          )}

          {updateFeedback && (
            <div className={`m3-inline-feedback ${updateFeedback.ok ? 'ok' : 'err'}`}>
              {updateFeedback.message}
            </div>
          )}

          {updateInfo?.notes && (
            <div className="m3-surface-card">
              <div className="m3-field-label">
                {updateInfo.title || `v${updateInfo.latestVersion}`} 更新说明
              </div>
              <pre className="m3-update-notes">{updateInfo.notes}</pre>
            </div>
          )}

          <div className="m3-sub-block">
            <div className="m3-group-caption">下载通道与自动检测</div>
            <div className="m3-list-group">
              <div className="m3-setting-row">
                <div className="m3-setting-copy">
                  <span className="m3-setting-title">启动时自动检查更新</span>
                  <span className="m3-setting-sub">每 12 小时静默检查一次，有新版本再提醒</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={updatePrefs.autoCheckOnLaunch}
                  className={`m3-switch ${updatePrefs.autoCheckOnLaunch ? 'on' : ''}`}
                  onClick={() =>
                    updatePrefField({ autoCheckOnLaunch: !updatePrefs.autoCheckOnLaunch })
                  }
                >
                  <span className="m3-switch-thumb">
                    {updatePrefs.autoCheckOnLaunch && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              </div>
            </div>

            <div className="m3-surface-card" style={{ marginTop: 10 }}>
              <div className="m3-field-label">更新与 APK 下载通道</div>
              <div className="m3-quick-presets">
                {(
                  [
                    { id: 'mirror', label: '国内免费镜像' },
                    { id: 'direct', label: 'GitHub 直连' },
                    { id: 'custom', label: '自定义前缀' },
                  ] as Array<{ id: DownloadMirrorMode; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`m3-tonal-chip ${updatePrefs.mirrorMode === opt.id ? 'active' : ''}`}
                    onClick={() => updatePrefField({ mirrorMode: opt.id })}
                  >
                    {updatePrefs.mirrorMode === opt.id && <Check size={13} strokeWidth={2.6} />}
                    {opt.label}
                  </button>
                ))}
              </div>
              {updatePrefs.mirrorMode === 'mirror' && (
                <div className="m3-setting-sub" style={{ marginTop: 8, lineHeight: 1.5 }}>
                  内置 4 个免代理免费镜像（
                  {BUILTIN_MIRROR_PREFIXES.map((p) =>
                    p.replace(/^https?:\/\//, '').replace(/\/+$/, '')
                  ).join(' → ')}
                  ），检查版本与下载均支持失败自动切换。
                </div>
              )}
              {updatePrefs.mirrorMode === 'custom' && (
                <div className="m3-field-block" style={{ marginTop: 8 }}>
                  <label className="m3-field-label" htmlFor="update-mirror-prefix">
                    镜像加速前缀 URL（失败时自动回退内置镜像）
                  </label>
                  <input
                    id="update-mirror-prefix"
                    className="m3-input mono"
                    placeholder="https://gh-proxy.org/"
                    value={updatePrefs.customMirrorPrefix}
                    onChange={(e) => updatePrefField({ customMirrorPrefix: e.target.value })}
                  />
                </div>
              )}
              <button
                type="button"
                className="m3-btn-tonal compact"
                style={{ marginTop: 8, alignSelf: 'flex-start' }}
                onClick={() =>
                  void openExternalBrowserUrl(updateInfo?.releaseUrl || GITHUB_RELEASES_PAGE)
                }
              >
                <ExternalLink size={14} />
                在浏览器打开 GitHub Releases
              </button>
            </div>
          </div>

          <div className="m3-group-footer">
            包名固定为 com.shixiang.flow，直接覆盖安装即可无缝升级，本机事项与配置不会丢失。
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: USER PROFILE ==================== */}
      {page === 'profile' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-surface-card">
            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="profile-name">
                姓名
              </label>
              <input
                id="profile-name"
                className="m3-input"
                placeholder="例如：张三"
                value={draft.userProfile?.name ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    userProfile: {
                      name: e.target.value,
                      studentId: draft.userProfile?.studentId ?? '',
                      extraInfo: draft.userProfile?.extraInfo ?? '',
                    },
                  })
                }
              />
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="profile-sid">
                学号
              </label>
              <input
                id="profile-sid"
                className="m3-input mono"
                placeholder="例如：2220000000"
                value={draft.userProfile?.studentId ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    userProfile: {
                      name: draft.userProfile?.name ?? '',
                      studentId: e.target.value,
                      extraInfo: draft.userProfile?.extraInfo ?? '',
                    },
                  })
                }
              />
            </div>

            <div className="m3-field-block">
              <label className="m3-field-label" htmlFor="profile-extra">
                其他补充信息（学院、班级、分组、宿舍、导师等）
              </label>
              <textarea
                id="profile-extra"
                className="m3-textarea"
                style={{ minHeight: 108 }}
                placeholder="例如：电气学院 自动化2201班，大物实验第3组，崇实书院..."
                value={draft.userProfile?.extraInfo ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    userProfile: {
                      name: draft.userProfile?.name ?? '',
                      studentId: draft.userProfile?.studentId ?? '',
                      extraInfo: e.target.value,
                    },
                  })
                }
              />
            </div>

            <button type="button" className="m3-btn-filled" onClick={handleSaveDraft}>
              <Check size={16} />
              保存我的信息
            </button>
          </div>

          {saveNotice && <div className="m3-inline-feedback ok">{saveNotice}</div>}

          <div className="m3-group-footer">
            此信息仅保存在手机本地，会自动注入到「内置 DS」与「AI 整理事项」上下文中。当你从微信/QQ用「以其他方式打开 → Task」打开课表、考场表、分组名单或通知文件时，内置 DS 可直接按你的姓名、学号与班级帮你精准查找。
          </div>
        </div>
      )}

      {/* ==================== LEVEL 2: SCHOOL (DZHZ VIA PC-BRIDGE) ==================== */}
      {page === 'school' && (
        <div className="m3-sheet-stack m3-subpage-enter">
          <div className="m3-surface-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="m3-setting-title">岱宗盒子服务状态</div>
                <div className="m3-setting-sub" style={{ marginTop: 2 }}>
                  {loadingSchoolStatus
                    ? '正在检测电脑桥接与岱宗盒子…'
                    : !schoolStatus?.bridgeReachable
                      ? schoolStatus?.message || '尚未连上电脑直连隧道'
                      : !schoolStatus.dzhzRunning
                        ? schoolStatus.message || '电脑已连上，但未启动岱宗盒子服务'
                        : schoolStatus.authenticated
                          ? '已登录校园教务 · 可直接同步或在内置 DS 中查询'
                          : schoolStatus.mfaPending
                            ? `等待短信/二次验证${schoolStatus.mfaSiteName ? `（${schoolStatus.mfaSiteName}）` : ''}`
                            : '岱宗盒子运行中 · 尚未登录教务'}
                </div>
              </div>
              <button
                type="button"
                className="m3-btn-tonal compact"
                disabled={loadingSchoolStatus}
                onClick={() => void refreshSchoolStatusNow()}
              >
                {loadingSchoolStatus ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                刷新
              </button>
            </div>

            {draft.school?.lastSyncedAt && (
              <div className="m3-setting-sub" style={{ marginTop: 8 }}>
                上次同步：{new Date(draft.school.lastSyncedAt).toLocaleString('zh-CN', { hour12: false })}
                {draft.school.lastSyncSummary ? `（${draft.school.lastSyncSummary}）` : ''}
              </div>
            )}
          </div>

          {/* Login / MFA panel when dzhz is running and not yet authenticated */}
          {schoolStatus?.dzhzRunning && !schoolStatus.authenticated && (
            <div className="m3-surface-card">
              {schoolStatus.mfaPending ? (
                <>
                  <div className="m3-field-block">
                    <label className="m3-field-label" htmlFor="school-mfa">
                      短信/二次验证码
                    </label>
                    <input
                      id="school-mfa"
                      className="m3-input mono"
                      placeholder="输入手机收到的验证码"
                      value={schoolMfaCode}
                      onChange={(e) => setSchoolMfaCode(e.target.value)}
                    />
                  </div>
                  <div className="m3-action-bar">
                    <button
                      type="button"
                      className="m3-btn-filled"
                      style={{ flex: 1 }}
                      disabled={schoolSubmittingMfa || !schoolMfaCode.trim()}
                      onClick={async () => {
                        setSchoolSubmittingMfa(true);
                        setSchoolFeedback(null);
                        try {
                          const res = await submitSchoolMfa(draft.mailbox, {
                            code: schoolMfaCode.trim(),
                          });
                          setSchoolMfaCode('');
                          setSchoolFeedback({ ok: res.ok, message: res.message || '已提交验证码' });
                          await refreshSchoolStatusNow();
                        } catch (err) {
                          setSchoolFeedback({
                            ok: false,
                            message: err instanceof Error ? err.message : String(err),
                          });
                        } finally {
                          setSchoolSubmittingMfa(false);
                        }
                      }}
                    >
                      {schoolSubmittingMfa ? <Loader2 size={15} className="spin" /> : <Check size={15} />}
                      提交验证码
                    </button>
                    <button
                      type="button"
                      className="m3-btn-tonal compact"
                      disabled={schoolSubmittingMfa}
                      onClick={async () => {
                        await submitSchoolMfa(draft.mailbox, { cancel: true }).catch(() => {});
                        await refreshSchoolStatusNow();
                      }}
                    >
                      取消
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="m3-field-block">
                    <label className="m3-field-label" htmlFor="school-user">
                      统一身份认证账号（学号 / NetID）
                    </label>
                    <input
                      id="school-user"
                      className="m3-input mono"
                      placeholder="输入学号或 NetID"
                      value={schoolUsername}
                      onChange={(e) => setSchoolUsername(e.target.value)}
                    />
                  </div>
                  <div className="m3-field-block">
                    <label className="m3-field-label" htmlFor="school-pass">
                      统一身份认证密码（仅透传至本机岱宗盒子，绝不保存）
                    </label>
                    <input
                      id="school-pass"
                      type="password"
                      className="m3-input"
                      placeholder="输入密码"
                      value={schoolPassword}
                      onChange={(e) => setSchoolPassword(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="m3-btn-filled"
                    disabled={schoolLoggingIn || !schoolUsername.trim() || !schoolPassword}
                    onClick={async () => {
                      setSchoolLoggingIn(true);
                      setSchoolFeedback(null);
                      try {
                        const res = await loginSchoolAccount(
                          draft.mailbox,
                          schoolUsername,
                          schoolPassword
                        );
                        setSchoolPassword('');
                        setSchoolFeedback({
                          ok: res.ok,
                          message: res.message || (res.authenticated ? '教务登录成功' : '已提交登录'),
                        });
                        if (res.authenticated) {
                          const next: AppSettings = {
                            ...draft,
                            school: {
                              enabled: true,
                              autoSyncOnOpen: draft.school?.autoSyncOnOpen ?? true,
                              syncExams: draft.school?.syncExams ?? true,
                              syncHomework: draft.school?.syncHomework ?? true,
                              lastSyncedAt: draft.school?.lastSyncedAt,
                              lastSyncSummary: draft.school?.lastSyncSummary,
                            },
                          };
                          setDraft(next);
                          onSaveSettings(next);
                        }
                        await refreshSchoolStatusNow();
                      } catch (err) {
                        setSchoolFeedback({
                          ok: false,
                          message: err instanceof Error ? err.message : String(err),
                        });
                        await refreshSchoolStatusNow();
                      } finally {
                        setSchoolLoggingIn(false);
                      }
                    }}
                  >
                    {schoolLoggingIn ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />}
                    登录校园教务
                  </button>
                </>
              )}
            </div>
          )}

          <div className="m3-sub-block">
            <div className="m3-group-caption">同步策略（零手机后台耗电）</div>
            <div className="m3-list-group">
              {[
                {
                  key: 'enabled' as const,
                  title: '启用校园教务同步',
                  sub: '开启后可在下方一键同步，或允许打开 App 时按间隔拉取',
                  value: draft.school?.enabled ?? false,
                },
                {
                  key: 'syncExams' as const,
                  title: '同步考试安排',
                  sub: '自动写入考试时间、考场地点与座号，并接入原生精准闹钟提醒',
                  value: draft.school?.syncExams ?? true,
                },
                {
                  key: 'syncHomework' as const,
                  title: '同步思源学堂作业 DDL',
                  sub: '自动导入未提交作业与测试截止时间，提交后自动勾选完成',
                  value: draft.school?.syncHomework ?? true,
                },
                {
                  key: 'autoSyncOnOpen' as const,
                  title: '打开 App 时自动静默同步（6 小时间隔）',
                  sub: '不启后台常驻服务，仅在打开 App 且距上次超过 6 小时时拉取',
                  value: draft.school?.autoSyncOnOpen ?? true,
                },
              ].map((row) => (
                <div key={row.key} className="m3-setting-row">
                  <div className="m3-setting-copy">
                    <span className="m3-setting-title">{row.title}</span>
                    <span className="m3-setting-sub">{row.sub}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={row.value}
                    className={`m3-switch ${row.value ? 'on' : ''}`}
                    onClick={() => {
                      const next: AppSettings = {
                        ...draft,
                        school: {
                          enabled: draft.school?.enabled ?? false,
                          autoSyncOnOpen: draft.school?.autoSyncOnOpen ?? true,
                          syncExams: draft.school?.syncExams ?? true,
                          syncHomework: draft.school?.syncHomework ?? true,
                          lastSyncedAt: draft.school?.lastSyncedAt,
                          lastSyncSummary: draft.school?.lastSyncSummary,
                          [row.key]: !row.value,
                        },
                      };
                      setDraft(next);
                      onSaveSettings(next);
                    }}
                  >
                    <span className="m3-switch-thumb">
                      {row.value && <Check size={12} strokeWidth={3} />}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="m3-action-bar">
            <button
              type="button"
              className="m3-btn-filled"
              style={{ flex: 1 }}
              disabled={isSyncingSchool || !schoolStatus?.authenticated}
              onClick={() => void onSyncSchoolNow()}
            >
              {isSyncingSchool ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} />}
              立即同步考试与作业
            </button>
            {schoolStatus?.authenticated && (
              <button
                type="button"
                className="m3-btn-tonal compact"
                onClick={async () => {
                  try {
                    const res = await logoutSchoolAccount(draft.mailbox);
                    setSchoolFeedback({ ok: res.ok, message: res.message || '已退出登录' });
                    await refreshSchoolStatusNow();
                  } catch (err) {
                    setSchoolFeedback({
                      ok: false,
                      message: err instanceof Error ? err.message : String(err),
                    });
                  }
                }}
              >
                <LogOut size={15} />
                退出
              </button>
            )}
          </div>

          {schoolFeedback && (
            <div className={`m3-inline-feedback ${schoolFeedback.ok ? 'ok' : 'err'}`}>
              {schoolFeedback.message}
            </div>
          )}

          <div className="m3-group-footer">
            使用方式：在电脑双击「电脑桥接助手.bat」选择「[4] 启动/配置岱宗盒子校园接口」即可自动拉取并启动本机 dzhz :server（127.0.0.1:8123）。登录后不仅能一键同步考试和思源学堂作业，还能直接在内置 DS 里问“我明天有什么课 / 这周有哪些作业 / 最近成绩 / 哪里有空教室”。
          </div>
        </div>
      )}
    </SheetDialog>
  );
}
