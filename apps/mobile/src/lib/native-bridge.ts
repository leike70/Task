import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import {
  getPrimaryTimestamp,
  type AppSettings,
  type Item,
} from '@shixiang/shared';
import { extractItemHighlights } from './format';

export interface PickedChatFilePayload {
  fileName: string;
  mimeType: string;
  summary: string;
  extractedText?: string;
  images?: Array<{ name: string; mimeType: string; dataUrl: string }>;
}

export interface SharedIntentPayload {
  target?: 'capture' | 'ds_chat';
  fileName?: string;
  text?: string;
  images?: Array<{ name: string; mimeType: string; dataUrl: string }>;
  files?: PickedChatFilePayload[];
}

export interface NotificationDiagnostics {
  native: boolean;
  notificationsEnabled: boolean;
  canScheduleExactAlarms: boolean;
  canDrawOverlays: boolean;
  pendingCount: number;
  sdkInt?: number;
  systemNowMs?: number;
  timeZone?: string;
}

interface WidgetBridgePluginInterface {
  consumePendingShare(): Promise<SharedIntentPayload>;
  consumePendingNotificationItem(): Promise<{ itemId?: string }>;
  getSystemTime(): Promise<{ nowMs: number; timeZone: string; offsetMinutes: number }>;
  showInstantNotification(options: {
    id?: number;
    title: string;
    body: string;
    itemId?: string;
  }): Promise<{ ok: boolean; systemNowMs: number }>;
  scheduleExactTestNotification(options: {
    delayMs: number;
    title: string;
    body: string;
  }): Promise<{
    ok: boolean;
    exact: boolean;
    canDrawOverlays?: boolean;
    systemNowMs: number;
    fireAtMs: number;
  }>;
  setAppThemeMode(options: { mode: 'light' | 'dark' | 'system'; palette?: string }): Promise<void>;
  syncExactReminders(options: {
    remindersJson: string;
  }): Promise<{ scheduledCount: number; systemNowMs: number; exact: boolean }>;
  getNotificationDiagnostics(): Promise<{
    notificationsEnabled: boolean;
    canScheduleExactAlarms: boolean;
    canDrawOverlays?: boolean;
    sdkInt: number;
    systemNowMs?: number;
    timeZone?: string;
    nativePendingCount?: number;
  }>;
  openNotificationSettings(): Promise<void>;
  openExactAlarmSettings(): Promise<void>;
  openOverlaySettings(): Promise<void>;
  pickChatFiles(): Promise<{
    cancelled?: boolean;
    files?: PickedChatFilePayload[];
  }>;
  getAppVersion(): Promise<{ versionName: string; versionCode: number }>;
  openExternalUrl(options: { url: string }): Promise<void>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstallApk(options: {
    url: string;
    versionName?: string;
  }): Promise<{ ok: boolean; needsPermission: boolean; filePath?: string }>;
  installDownloadedApk(options: {
    filePath: string;
  }): Promise<{ ok: boolean; needsPermission: boolean }>;
  addListener(
    eventName: 'apkDownloadProgress',
    listenerFunc: (event: ApkDownloadProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface ApkDownloadProgress {
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
}

const WidgetBridge = registerPlugin<WidgetBridgePluginInterface>('WidgetBridge');

const REMINDER_CHANNEL_ID = 'shixiang_reminders_v2';
const DSH_CHANNEL_ID = 'shixiang_dsh_v1';

let channelsReady = false;

async function ensureNotificationChannels(): Promise<void> {
  if (!Capacitor.isNativePlatform() || channelsReady) return;
  try {
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: '日程与待办精准提醒',
      description: '在设定的时间节点弹出横幅与响铃提醒',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
      lightColor: '#0B57D0',
    });
    await LocalNotifications.createChannel({
      id: DSH_CHANNEL_ID,
      name: '电脑版 DSH 执行通知',
      description: '电脑端 DSH 完成远程任务后的结果推送',
      importance: 4,
      visibility: 1,
      sound: 'default',
      vibration: true,
    });
    channelsReady = true;
  } catch {
    // ignore channel errors on non-Android platforms
  }
}

export async function triggerHaptic(style: 'light' | 'medium' = 'light'): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Haptics.impact({
      style: style === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
    });
  } catch {
    // ignore on unsupported devices
  }
}

export async function consumePendingAndroidShare(): Promise<SharedIntentPayload | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await WidgetBridge.consumePendingShare();
    if (
      res &&
      (res.text ||
        (res.images && res.images.length > 0) ||
        (res.files && res.files.length > 0))
    ) {
      return res;
    }
  } catch {
    // ignore
  }
  return null;
}

function stableReminderId(itemId: string, leadMinutes: number, anchor: 'start' | 'due'): number {
  const key = `${itemId}:${anchor}:${leadMinutes}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) | 0;
  }
  return 1000 + (Math.abs(hash) % 850_000);
}

export async function getSystemClockSnapshot(): Promise<{
  nowMs: number;
  timeZone: string;
  fromNative: boolean;
}> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await WidgetBridge.getSystemTime();
      if (typeof res?.nowMs === 'number' && res.nowMs > 0) {
        return {
          nowMs: res.nowMs,
          timeZone: res.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
          fromNative: true,
        };
      }
    } catch {
      // fallback to JS clock
    }
  }
  return {
    nowMs: Date.now(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
    fromNative: false,
  };
}

function formatClockHms(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Schedules high-priority exact Android local notifications ahead of upcoming deadlines/events
 * anchored directly to the device's Android system clock (AlarmManager.setAlarmClock).
 */
export async function rescheduleLocalReminders(
  items: Item[],
  cfg: AppSettings['notifications']
): Promise<{ scheduledCount: number; granted: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    return { scheduledCount: 0, granted: false };
  }
  try {
    await ensureNotificationChannels();

    // Always clear legacy Capacitor-scheduled reminder IDs so there are zero duplicate notifications
    try {
      const pending = await LocalNotifications.getPending();
      const reminderPending = pending.notifications.filter((n) => n.id >= 1000 && n.id < 900_000);
      if (reminderPending.length > 0) {
        await LocalNotifications.cancel({ notifications: reminderPending });
      }
    } catch {
      // ignore
    }

    if (!cfg.enabled || cfg.leadMinutesBefore.length === 0) {
      await WidgetBridge.syncExactReminders({ remindersJson: '[]' });
      return { scheduledCount: 0, granted: true };
    }

    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
      if (perm.display !== 'granted') {
        await WidgetBridge.syncExactReminders({ remindersJson: '[]' });
        return { scheduledCount: 0, granted: false };
      }
    }

    const clock = await getSystemClockSnapshot();
    const now = clock.nowMs;
    const candidates: Array<{
      id: number;
      fireAt: number;
      title: string;
      body: string;
      itemId: string;
    }> = [];

    for (const item of items) {
      if (item.status !== 'active') continue;

      const startMs = item.startAt ? Date.parse(item.startAt) : Number.NaN;
      const dueMs = item.dueAt ? Date.parse(item.dueAt) : Number.NaN;
      const hasStart = !Number.isNaN(startMs) && startMs > now + 2_000;
      const hasDue = !Number.isNaN(dueMs) && dueMs > now + 2_000;

      const anchors: Array<{ anchor: 'start' | 'due'; targetMs: number }> = [];
      if (hasStart) {
        anchors.push({ anchor: 'start', targetMs: startMs });
      }
      if (hasDue && (!hasStart || Math.abs(dueMs - startMs) >= 60_000)) {
        anchors.push({ anchor: 'due', targetMs: dueMs });
      }
      if (anchors.length === 0) {
        const fallbackMs = getPrimaryTimestamp(item);
        if (fallbackMs && fallbackMs > now + 2_000) {
          anchors.push({
            anchor: item.kind === 'event' ? 'start' : 'due',
            targetMs: fallbackMs,
          });
        }
      }
      if (anchors.length === 0) continue;

      const highlights = extractItemHighlights(item);

      for (const { anchor, targetMs } of anchors) {
        const d = new Date(targetMs);
        const clockText = `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const bodyParts = [item.title];
        if (highlights.location) bodyParts.push(`地点：${highlights.location}`);
        bodyParts.push(`${anchor === 'start' ? '开始' : '截止'} ${clockText}`);

        for (const leadMin of cfg.leadMinutesBefore) {
          const fireAt = targetMs - leadMin * 60 * 1000;
          if (fireAt <= now + 2_000) continue;

          let title: string;
          if (leadMin === 0) {
            title = anchor === 'start' ? '日程现在开始' : '截止时间已到';
          } else if (leadMin >= 1440) {
            const days = Math.round(leadMin / 1440);
            title = anchor === 'start' ? `开始提醒 · ${days} 天后开始` : `截止提醒 · 剩 ${days} 天`;
          } else if (leadMin >= 60) {
            const hours = Math.round(leadMin / 60);
            title = anchor === 'start' ? `开始提醒 · ${hours} 小时后开始` : `截止提醒 · 剩 ${hours} 小时`;
          } else {
            title = anchor === 'start' ? `开始提醒 · ${leadMin} 分钟后开始` : `截止提醒 · 剩 ${leadMin} 分钟`;
          }

          candidates.push({
            id: stableReminderId(item.id, leadMin, anchor),
            fireAt,
            title,
            body: bodyParts.join(' · '),
            itemId: item.id,
          });
        }
      }
    }

    // Prioritize soonest reminders first so imminent alerts are never crowded out
    candidates.sort((a, b) => a.fireAt - b.fireAt);
    const toSchedule = candidates.slice(0, 60);

    const syncRes = await WidgetBridge.syncExactReminders({
      remindersJson: JSON.stringify(toSchedule),
    });

    return { scheduledCount: syncRes?.scheduledCount ?? toSchedule.length, granted: true };
  } catch {
    return { scheduledCount: 0, granted: false };
  }
}

export async function getNotificationDiagnostics(): Promise<NotificationDiagnostics> {
  if (!Capacitor.isNativePlatform()) {
    return {
      native: false,
      notificationsEnabled: false,
      canScheduleExactAlarms: false,
      canDrawOverlays: false,
      pendingCount: 0,
      systemNowMs: Date.now(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local',
    };
  }
  try {
    await ensureNotificationChannels();
    const diag = await WidgetBridge.getNotificationDiagnostics();
    return {
      native: true,
      notificationsEnabled: Boolean(diag.notificationsEnabled),
      canScheduleExactAlarms: Boolean(diag.canScheduleExactAlarms),
      canDrawOverlays: Boolean(diag.canDrawOverlays),
      pendingCount: diag.nativePendingCount ?? 0,
      sdkInt: diag.sdkInt,
      systemNowMs: diag.systemNowMs ?? Date.now(),
      timeZone: diag.timeZone,
    };
  } catch {
    return {
      native: true,
      notificationsEnabled: false,
      canScheduleExactAlarms: false,
      canDrawOverlays: false,
      pendingCount: 0,
      systemNowMs: Date.now(),
    };
  }
}

export async function sendInstantTestNotification(): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: '请在 Android 手机 App 内测试系统弹窗通知' };
  }
  try {
    await ensureNotificationChannels();
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return { ok: false, message: '系统通知权限未开启，请点下方「系统通知与横幅设置」开启' };
    }

    const clock = await getSystemClockSnapshot();
    const nowText = formatClockHms(clock.nowMs);
    const res = await WidgetBridge.showInstantNotification({
      title: 'Task · 即时通知测试',
      body: `系统时间 ${nowText}，点击即弹窗通知通道完全正常！`,
    });
    if (!res.ok) {
      return { ok: false, message: '系统拦截了通知弹窗，请点下方「系统通知与横幅设置」开启横幅权限' };
    }
    return {
      ok: true,
      message: `已于系统时间 ${formatClockHms(res.systemNowMs)} 立即弹出通知（零延迟）`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `即时弹窗失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function sendTestNotificationNow(): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: '请在 Android 手机 App 内测试系统弹窗通知' };
  }
  try {
    await ensureNotificationChannels();
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') {
      return { ok: false, message: '系统通知权限未开启，请点下方「系统通知与横幅设置」开启' };
    }

    const res = await WidgetBridge.scheduleExactTestNotification({
      delayMs: 5000,
      title: 'Task · 5秒系统闹钟测试',
      body: '已按手机系统时钟通过 AlarmClock 精准触发，到点绝不延迟！',
    });
    const startClock = formatClockHms(res.systemNowMs);
    const fireClock = formatClockHms(res.fireAtMs);
    const overlayHint =
      res.canDrawOverlays === false
        ? '（提示：未开悬浮窗权限，切到桌面仅通知栏提醒；先点下方开启悬浮窗即可在任何软件外直接滑出底部弹窗）'
        : '（现在可切到桌面或其他软件，5 秒后底部卡片直接浮现）';
    if (!res.exact) {
      return {
        ok: true,
        message: `当前系统时间 ${startClock} → 目标 ${fireClock}（未开精确闹钟可能略有延迟）${overlayHint}`,
      };
    }
    return {
      ok: true,
      message: `已按系统时间排程：${startClock} → ${fireClock} 准点触发${overlayHint}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: `排程 5 秒测试失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function openSystemNotificationSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await WidgetBridge.openNotificationSettings();
  } catch {
    // ignore
  }
}

export async function openSystemExactAlarmSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await WidgetBridge.openExactAlarmSettings();
  } catch {
    // ignore
  }
}

export async function openSystemOverlaySettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await WidgetBridge.openOverlaySettings();
  } catch {
    // ignore
  }
}

export async function syncNativeThemeMode(
  mode: AppSettings['theme'],
  palette?: AppSettings['palette']
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await WidgetBridge.setAppThemeMode({ mode, palette: palette ?? 'classic' });
  } catch {
    // ignore
  }
}

export function isNativeAndroidPlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export async function pickNativeChatFiles(): Promise<{
  cancelled: boolean;
  files: PickedChatFilePayload[];
}> {
  if (!Capacitor.isNativePlatform()) {
    return { cancelled: true, files: [] };
  }
  const res = await WidgetBridge.pickChatFiles();
  return {
    cancelled: Boolean(res?.cancelled),
    files: Array.isArray(res?.files) ? res.files : [],
  };
}

export function subscribeNotificationTap(onTapItemId: (itemId: string) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let active = true;
  let lnHandle: { remove: () => Promise<void> } | null = null;
  let appHandle: { remove: () => Promise<void> } | null = null;

  const checkNativeTap = async () => {
    try {
      const res = await WidgetBridge.consumePendingNotificationItem();
      if (active && res?.itemId) {
        onTapItemId(res.itemId);
      }
    } catch {
      // ignore
    }
  };

  void checkNativeTap();

  void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
    if (isActive && active) {
      void checkNativeTap();
    }
  }).then((h) => {
    appHandle = h;
  });

  void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
    const itemId = event.notification?.extra?.itemId;
    if (typeof itemId === 'string' && itemId) {
      onTapItemId(itemId);
    }
  }).then((h) => {
    lnHandle = h;
  });
  return () => {
    active = false;
    void lnHandle?.remove();
    void appHandle?.remove();
  };
}

export async function notifyDispatchCompleted(title: string, summary: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await ensureNotificationChannels();
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 960_000 + Math.floor(Date.now() % 30_000),
          title: `电脑版 DSH 已完成：${title}`,
          body: summary.slice(0, 120),
          channelId: DSH_CHANNEL_ID,
          smallIcon: 'ic_stat_shixiang',
          sound: 'default',
          autoCancel: true,
          schedule: { at: new Date(Date.now() + 800), allowWhileIdle: true },
        },
      ],
    });
  } catch {
    // ignore
  }
}

export async function getNativeAppVersion(): Promise<{
  versionName: string;
  versionCode: number;
}> {
  const fallback = typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '1.5.0';
  if (!Capacitor.isNativePlatform()) {
    return { versionName: fallback, versionCode: 0 };
  }
  try {
    const info = await WidgetBridge.getAppVersion();
    if (info?.versionName) {
      return {
        versionName: info.versionName,
        versionCode: Number(info.versionCode) || 0,
      };
    }
  } catch {
    // fallback to build-time version
  }
  return { versionName: fallback, versionCode: 0 };
}

export async function openExternalBrowserUrl(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await WidgetBridge.openExternalUrl({ url });
      return;
    } catch {
      // fallback to window.open
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function openInstallUnknownAppsSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await WidgetBridge.openInstallPermissionSettings();
  } catch {
    // ignore
  }
}

export async function downloadAndInstallApkNative(
  url: string,
  versionName?: string
): Promise<{ ok: boolean; needsPermission: boolean; filePath?: string }> {
  if (!Capacitor.isNativePlatform()) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true, needsPermission: false };
  }
  return WidgetBridge.downloadAndInstallApk({ url, versionName });
}

export async function installDownloadedApkNative(
  filePath: string
): Promise<{ ok: boolean; needsPermission: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, needsPermission: false };
  }
  return WidgetBridge.installDownloadedApk({ filePath });
}

export function subscribeApkDownloadProgress(
  onProgress: (progress: ApkDownloadProgress) => void
): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let active = true;
  let handle: { remove: () => Promise<void> } | null = null;
  void WidgetBridge.addListener('apkDownloadProgress', (event) => {
    if (active) onProgress(event);
  }).then((h) => {
    if (!active) {
      void h.remove();
    } else {
      handle = h;
    }
  });
  return () => {
    active = false;
    void handle?.remove();
  };
}
