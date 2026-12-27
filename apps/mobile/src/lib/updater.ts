import { getNativeAppVersion } from './native-bridge';

export const GITHUB_REPO = 'leike70/Task';
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
const GITHUB_LATEST_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const GITHUB_RELEASES_ATOM = `https://github.com/${GITHUB_REPO}/releases.atom`;
const GITHUB_RAW_PACKAGE_JSON = `https://raw.githubusercontent.com/${GITHUB_REPO}/main/apps/mobile/package.json`;

/** Verified free domestic GitHub Release mirror prefixes, ordered by speed & stability. */
export const BUILTIN_MIRROR_PREFIXES = [
  'https://gh-proxy.org/',
  'https://ghproxy.net/',
  'https://hk.gh-proxy.com/',
  'https://v6.gh-proxy.com/',
] as const;

const LEGACY_BROKEN_PREFIXES = new Set(['https://ghfast.top', 'https://ghfast.top/']);

const UPDATE_PREFS_KEY = 'shixiang_update_prefs_v1';

export type DownloadMirrorMode = 'mirror' | 'direct' | 'custom';

export interface DownloadCandidate {
  label: string;
  url: string;
}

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
  sourceLabel?: string;
}

const DEFAULT_UPDATE_PREFS: UpdatePreferences = {
  autoCheckOnLaunch: true,
  mirrorMode: 'mirror',
  customMirrorPrefix: BUILTIN_MIRROR_PREFIXES[0],
};

function normalizeMirrorPrefix(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function mirrorHostLabel(prefix: string): string {
  try {
    return new URL(prefix).hostname;
  } catch {
    return prefix.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  }
}

export function loadUpdatePreferences(): UpdatePreferences {
  try {
    const raw = localStorage.getItem(UPDATE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_UPDATE_PREFS };
    const parsed = JSON.parse(raw) as Partial<UpdatePreferences> & { mirrorMode?: string };
    let mirrorMode: DownloadMirrorMode = 'mirror';
    if (parsed.mirrorMode === 'direct') {
      mirrorMode = 'direct';
    } else if (parsed.mirrorMode === 'custom') {
      mirrorMode = 'custom';
    } else if (parsed.mirrorMode === 'mirror' || parsed.mirrorMode === 'ghfast') {
      mirrorMode = 'mirror';
    }
    const rawCustom = (parsed.customMirrorPrefix ?? '').trim();
    const customMirrorPrefix =
      !rawCustom || LEGACY_BROKEN_PREFIXES.has(rawCustom)
        ? BUILTIN_MIRROR_PREFIXES[0]
        : rawCustom;
    return {
      autoCheckOnLaunch: parsed.autoCheckOnLaunch ?? true,
      mirrorMode,
      customMirrorPrefix,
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

export function resolveDownloadCandidates(
  rawUrl: string,
  prefs: UpdatePreferences
): DownloadCandidate[] {
  if (!rawUrl) return [];
  const candidates: DownloadCandidate[] = [];
  const seen = new Set<string>();
  const push = (label: string, url: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    candidates.push({ label, url });
  };

  const builtinMirrors = BUILTIN_MIRROR_PREFIXES.map((prefix, idx) => ({
    label: `国内镜像 ${idx + 1} (${mirrorHostLabel(prefix)})`,
    url: `${prefix}${rawUrl}`,
  }));

  if (prefs.mirrorMode === 'custom') {
    const custom = normalizeMirrorPrefix(prefs.customMirrorPrefix);
    if (custom) {
      push(`自定义镜像 (${mirrorHostLabel(custom)})`, `${custom}${rawUrl}`);
    }
    for (const item of builtinMirrors) push(item.label, item.url);
    push('GitHub 直连', rawUrl);
    return candidates;
  }

  if (prefs.mirrorMode === 'direct') {
    push('GitHub 直连', rawUrl);
    for (const item of builtinMirrors) push(item.label, item.url);
    return candidates;
  }

  // Default: 'mirror' — try all verified domestic mirrors first, then direct fallback
  for (const item of builtinMirrors) push(item.label, item.url);
  push('GitHub 直连', rawUrl);
  return candidates;
}

export function resolveDownloadUrl(rawUrl: string, prefs: UpdatePreferences): string {
  return resolveDownloadCandidates(rawUrl, prefs)[0]?.url ?? rawUrl;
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

async function fetchTextWithTimeout(
  url: string,
  timeoutMs = 8_000,
  headers?: Record<string, string>
): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 8_000,
  headers?: Record<string, string>
): Promise<T> {
  const text = await fetchTextWithTimeout(url, timeoutMs, headers);
  return JSON.parse(text) as T;
}

interface ParsedReleaseMeta {
  latestVersion: string;
  title: string;
  notes: string;
  publishedAt: string | null;
  releaseUrl: string;
  apkUrl: string | null;
  apkName: string | null;
  apkSizeBytes: number;
  sourceLabel: string;
}

function buildStandardReleaseMeta(
  tagRaw: string,
  extra: {
    title?: string;
    notes?: string;
    publishedAt?: string | null;
    releaseUrl?: string;
    sourceLabel: string;
  }
): ParsedReleaseMeta {
  const ver = normalizeVersion(tagRaw);
  const tag = tagRaw.trim().startsWith('v') ? tagRaw.trim() : `v${ver}`;
  const apkName = `Task-${tag}.apk`;
  return {
    latestVersion: ver,
    title: (extra.title || `Task ${tag}`).trim(),
    notes: (extra.notes || '').trim(),
    publishedAt: extra.publishedAt ?? null,
    releaseUrl: extra.releaseUrl || `https://github.com/${GITHUB_REPO}/releases/tag/${tag}`,
    apkUrl: `https://github.com/${GITHUB_REPO}/releases/download/${tag}/${apkName}`,
    apkName,
    apkSizeBytes: 0,
    sourceLabel: extra.sourceLabel,
  };
}

function htmlToPlainReleaseNotes(html: string): string {
  if (!html.trim()) return '';
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
    doc.querySelectorAll('li').forEach((li) => {
      li.textContent = `• ${(li.textContent || '').trim()}\n`;
    });
    doc.querySelectorAll('p, h1, h2, h3, h4, div').forEach((el) => {
      el.append('\n');
    });
    return (doc.body.textContent || '')
      .replace(/\r\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return html.replace(/<[^>]+>/g, '').trim();
  }
}

function parseReleasesAtom(xmlText: string, sourceLabel: string): ParsedReleaseMeta {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  const entry = doc.querySelector('entry');
  if (!entry) {
    throw new Error('Atom feed missing <entry>');
  }
  const linkHref = entry.querySelector('link')?.getAttribute('href') || '';
  const idText = entry.querySelector('id')?.textContent || '';
  const tagMatch =
    linkHref.match(/\/releases\/tag\/([^/?#]+)/) ||
    idText.match(/\/([^/]+)$/);
  const tag = tagMatch?.[1]?.trim();
  if (!tag) {
    throw new Error('Atom feed missing release tag');
  }
  const title = entry.querySelector('title')?.textContent?.trim() || `Task ${tag}`;
  const updated = entry.querySelector('updated')?.textContent?.trim() || null;
  const contentHtml = entry.querySelector('content')?.textContent || '';
  return buildStandardReleaseMeta(tag, {
    title,
    notes: htmlToPlainReleaseNotes(contentHtml),
    publishedAt: updated,
    releaseUrl: linkHref || undefined,
    sourceLabel,
  });
}

async function fetchFromGitHubApi(): Promise<ParsedReleaseMeta> {
  const release = await fetchJsonWithTimeout<GitHubLatestRelease>(GITHUB_LATEST_API, 6_500, {
    Accept: 'application/vnd.github+json',
  });
  const latestVersion = normalizeVersion(release.tag_name || release.name || '');
  if (!latestVersion || latestVersion === '0.0.0') {
    throw new Error('GitHub API 返回版本号为空');
  }
  const apkAsset = (release.assets ?? []).find((a) =>
    (a.name ?? '').toLowerCase().endsWith('.apk')
  );
  const tag = release.tag_name?.trim() || `v${latestVersion}`;
  return {
    latestVersion,
    title: (release.name || `Task ${tag}`).trim(),
    notes: (release.body || '').trim(),
    publishedAt: release.published_at ?? null,
    releaseUrl: release.html_url || GITHUB_RELEASES_PAGE,
    apkUrl:
      apkAsset?.browser_download_url ??
      `https://github.com/${GITHUB_REPO}/releases/download/${tag}/Task-${tag}.apk`,
    apkName: apkAsset?.name ?? `Task-${tag}.apk`,
    apkSizeBytes: Number(apkAsset?.size) || 0,
    sourceLabel: 'GitHub API',
  };
}

async function fetchFromMirrorAtom(prefix: string): Promise<ParsedReleaseMeta> {
  const host = mirrorHostLabel(prefix);
  const xml = await fetchTextWithTimeout(`${prefix}${GITHUB_RELEASES_ATOM}`, 7_000);
  return parseReleasesAtom(xml, `国内镜像 (${host})`);
}

async function fetchFromPackageJsonUrl(url: string, sourceLabel: string): Promise<ParsedReleaseMeta> {
  const pkg = await fetchJsonWithTimeout<{ version?: string }>(url, 6_500);
  if (!pkg.version) {
    throw new Error('package.json 缺少 version 字段');
  }
  return buildStandardReleaseMeta(pkg.version, {
    notes: '已通过国内高速镜像检测到新版本，点击下方按钮可直接下载安装包覆盖升级。',
    sourceLabel,
  });
}

export async function checkForAppUpdate(): Promise<ReleaseUpdateInfo> {
  const currentInfo = await getNativeAppVersion();
  const currentVersion = normalizeVersion(currentInfo.versionName);
  const prefs = loadUpdatePreferences();

  const providers: Array<() => Promise<ParsedReleaseMeta>> = [];

  if (prefs.mirrorMode === 'direct') {
    providers.push(fetchFromGitHubApi);
    providers.push(() => fetchFromMirrorAtom(BUILTIN_MIRROR_PREFIXES[0]));
  } else {
    if (prefs.mirrorMode === 'custom') {
      const custom = normalizeMirrorPrefix(prefs.customMirrorPrefix);
      if (custom && custom !== BUILTIN_MIRROR_PREFIXES[0]) {
        providers.push(() => fetchFromMirrorAtom(custom));
      }
    }
    // Primary: CORS-enabled domestic Atom feed (~0.8s, includes full release notes, zero API rate limit)
    providers.push(() => fetchFromMirrorAtom(BUILTIN_MIRROR_PREFIXES[0]));
    // Fallback 1: GitHub official API (works when proxy/network reaches api.github.com)
    providers.push(fetchFromGitHubApi);
  }

  // Fallback 2..4: CORS-enabled domestic package.json mirrors (no VPN required)
  providers.push(() =>
    fetchFromPackageJsonUrl(
      `${BUILTIN_MIRROR_PREFIXES[1]}${GITHUB_RAW_PACKAGE_JSON}`,
      '国内镜像 (ghproxy.net)'
    )
  );
  providers.push(() =>
    fetchFromPackageJsonUrl(
      `https://cdn.jsdelivr.net/gh/${GITHUB_REPO}@main/apps/mobile/package.json`,
      'jsDelivr CDN'
    )
  );
  providers.push(() =>
    fetchFromPackageJsonUrl(
      `https://fastly.jsdelivr.net/gh/${GITHUB_REPO}@main/apps/mobile/package.json`,
      'Fastly CDN'
    )
  );

  let parsed: ParsedReleaseMeta | null = null;
  let lastError = '';
  for (const run of providers) {
    try {
      parsed = await run();
      break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  if (!parsed) {
    if (lastError.includes('AbortError') || lastError.toLowerCase().includes('abort')) {
      throw new Error('所有更新线路均超时，请检查网络连接后重试');
    }
    throw new Error(`检查更新失败（${lastError || '网络不可用'}），可在下方打开 Releases 页面查看`);
  }

  saveUpdatePreferences({ ...prefs, lastCheckedAt: Date.now() });

  return {
    currentVersion,
    latestVersion: parsed.latestVersion,
    hasUpdate: compareSemver(parsed.latestVersion, currentVersion) > 0,
    title: parsed.title,
    notes: parsed.notes,
    publishedAt: parsed.publishedAt,
    releaseUrl: parsed.releaseUrl,
    apkUrl: parsed.apkUrl,
    apkName: parsed.apkName,
    apkSizeBytes: parsed.apkSizeBytes,
    checkedAt: Date.now(),
    sourceLabel: parsed.sourceLabel,
  };
}

export function shouldAutoCheckNow(prefs: UpdatePreferences): boolean {
  if (!prefs.autoCheckOnLaunch) return false;
  if (!prefs.lastCheckedAt) return true;
  // At most once every 12 hours silently on launch
  return Date.now() - prefs.lastCheckedAt > 12 * 60 * 60 * 1000;
}
