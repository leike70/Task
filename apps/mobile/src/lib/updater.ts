import { getNativeAppVersion } from './native-bridge';

export const GITHUB_REPO = 'leike70/Task';
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

const UPDATE_PREFS_KEY = 'shixiang_update_prefs_v1';

export type DownloadMirrorMode = 'direct' | 'ghfast' | 'custom';

export interface UpdatePreferences {
  autoCheckOnLaunch: boolean;
  mirrorMode: DownloadMirrorMode;
  customMirrorPrefix: string;
  skippedVersion?: string;
  lastCheckedAt?: number;
}

export interface ReleaseUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  title: string;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  apkUrl: string | null;
  apkName: string | null;
  apkSizeBytes: number;
  checkedAt: number;
}

const DEFAULT_UPDATE_PREFS: UpdatePreferences = {
  autoCheckOnLaunch: true,
  mirrorMode: 'direct',
  customMirrorPrefix: 'https://ghfast.top/',
};

export function loadUpdatePreferences(): UpdatePreferences {
  try {
    const raw = localStorage.getItem(UPDATE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UPDATE_PREFS };
    const parsed = JSON.parse(raw) as Partial<UpdatePreferences>;
    return {
      autoCheckOnLaunch: parsed.autoCheckOnLaunch ?? true,
      mirrorMode:
        parsed.mirrorMode === 'ghfast' || parsed.mirrorMode === 'custom'
          ? parsed.mirrorMode
          : 'direct',
      customMirrorPrefix: parsed.customMirrorPrefix || 'https://ghfast.top/',
      skippedVersion: parsed.skippedVersion,
      lastCheckedAt: parsed.lastCheckedAt,
    };
  } catch {
    return { ...DEFAULT_UPDATE_PREFS };
  }
}

export function saveUpdatePreferences(next: UpdatePreferences): void {
  try {
    localStorage.setItem(UPDATE_PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^[vV]/, '').split('-')[0] || '0.0.0';
}

/**
 * Returns >0 if remote > current, 0 if equal, <0 if remote < current.
 */
export function compareSemver(remoteRaw: string, currentRaw: string): number {
  const a = normalizeVersion(remoteRaw)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const b = normalizeVersion(currentRaw)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function resolveDownloadUrl(rawUrl: string, prefs: UpdatePreferences): string {
  if (!rawUrl) return rawUrl;
  if (prefs.mirrorMode === 'ghfast') {
    return `https://ghfast.top/${rawUrl}`;
  }
  if (prefs.mirrorMode === 'custom') {
    const prefix = prefs.customMirrorPrefix.trim();
    if (prefix) {
      return `${prefix.endsWith('/') ? prefix : `${prefix}/`}${rawUrl}`;
    }
  }
  return rawUrl;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface GitHubAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubLatestRelease {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 10_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkForAppUpdate(): Promise<ReleaseUpdateInfo> {
  const currentInfo = await getNativeAppVersion();
  const currentVersion = normalizeVersion(currentInfo.versionName);

  let release: GitHubLatestRelease;
  try {
    release = await fetchJsonWithTimeout<GitHubLatestRelease>(GITHUB_LATEST_API, 10_000);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('AbortError') || msg.toLowerCase().includes('abort')) {
      throw new Error('连接 GitHub 超时，请检查网络或代理后重试');
    }
    if (msg.includes('403')) {
      throw new Error('GitHub 接口暂时限流，请稍后再试或直接打开 Releases 页面查看');
    }
    throw new Error(`检查更新失败（${msg}），可尝试在下方用浏览器打开 Releases 页面`);
  }

  const latestVersion = normalizeVersion(release.tag_name || release.name || currentVersion);
  const apkAsset = (release.assets ?? []).find((a) =>
    (a.name ?? '').toLowerCase().endsWith('.apk')
  );

  const prefs = loadUpdatePreferences();
  saveUpdatePreferences({ ...prefs, lastCheckedAt: Date.now() });

  return {
    currentVersion,
    latestVersion,
    hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
    title: (release.name || `Task v${latestVersion}`).trim(),
    notes: (release.body || '').trim(),
    publishedAt: release.published_at ?? null,
    releaseUrl: release.html_url || GITHUB_RELEASES_PAGE,
    apkUrl: apkAsset?.browser_download_url ?? null,
    apkName: apkAsset?.name ?? null,
    apkSizeBytes: Number(apkAsset?.size) || 0,
    checkedAt: Date.now(),
  };
}

export function shouldAutoCheckNow(prefs: UpdatePreferences): boolean {
  if (!prefs.autoCheckOnLaunch) return false;
  if (!prefs.lastCheckedAt) return true;
  // At most once every 12 hours silently on launch
  return Date.now() - prefs.lastCheckedAt > 12 * 60 * 60 * 1000;
}
