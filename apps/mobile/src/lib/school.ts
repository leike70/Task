import type {
  AppSettings,
  Item,
  SchoolQueryKind,
  SchoolStatusSnapshot,
  SchoolSyncPayload,
} from '@shixiang/shared';
import { resolveDirectBridgeEndpoint } from './mailbox';

async function bridgeSchoolFetch<T>(
  mailboxCfg: AppSettings['mailbox'],
  path: string,
  init: RequestInit = {},
  timeoutMs = 25_000,
  signal?: AbortSignal
): Promise<T> {
  let endpoint = await resolveDirectBridgeEndpoint(mailboxCfg, false);
  if (!endpoint) {
    throw new Error('尚未连上电脑直连隧道，请确认电脑已启动「电脑桥接助手.bat」并在设置中配对');
  }

  const doFetch = async (target: { url: string; token: string }) => {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(`${target.url}${path}`, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(target.token ? { Authorization: `Bearer ${target.token}` } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  };

  let res: Response;
  try {
    res = await doFetch(endpoint);
  } catch (err) {
    if (signal?.aborted) throw err;
    // One automatic retry after refreshing Gist in case pc-bridge just rebuilt its tunnel URL
    const refreshed = await resolveDirectBridgeEndpoint(mailboxCfg, true);
    if (!refreshed || refreshed.url === endpoint.url) {
      throw new Error('电脑直连隧道暂不可达，请确认电脑开机并运行「电脑桥接助手.bat」');
    }
    endpoint = refreshed;
    res = await doFetch(endpoint);
  }

  const text = await res.text().catch(() => '');
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    const msg =
      parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message?: string }).message)
        : parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error?: string }).error)
          : `HTTP ${res.status}`;
    throw new Error(msg || `请求失败 (${res.status})`);
  }
  return parsed as T;
}

export async function fetchSchoolStatus(
  mailboxCfg: AppSettings['mailbox']
): Promise<SchoolStatusSnapshot> {
  try {
    return await bridgeSchoolFetch<SchoolStatusSnapshot>(
      mailboxCfg,
      '/api/school/status',
      { method: 'GET' },
      10_000
    );
  } catch (err) {
    return {
      bridgeReachable: false,
      dzhzRunning: false,
      authenticated: false,
      mfaPending: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function loginSchoolAccount(
  mailboxCfg: AppSettings['mailbox'],
  username: string,
  password: string
): Promise<{ ok: boolean; authenticated: boolean; message: string }> {
  return await bridgeSchoolFetch(
    mailboxCfg,
    '/api/school/login',
    {
      method: 'POST',
      body: JSON.stringify({ username: username.trim(), password }),
    },
    45_000
  );
}

export async function logoutSchoolAccount(
  mailboxCfg: AppSettings['mailbox']
): Promise<{ ok: boolean; message: string }> {
  return await bridgeSchoolFetch(
    mailboxCfg,
    '/api/school/logout',
    { method: 'POST', body: '{}' },
    10_000
  );
}

export async function fetchSchoolMfa(
  mailboxCfg: AppSettings['mailbox']
): Promise<{ pending: boolean; siteName?: string | null; attemptsLeft?: number | null }> {
  return await bridgeSchoolFetch(mailboxCfg, '/api/school/mfa', { method: 'GET' }, 8_000);
}

export async function submitSchoolMfa(
  mailboxCfg: AppSettings['mailbox'],
  payload: { code?: string; cancel?: boolean }
): Promise<{ ok: boolean; pending: boolean; message: string }> {
  return await bridgeSchoolFetch(
    mailboxCfg,
    '/api/school/mfa',
    { method: 'POST', body: JSON.stringify(payload) },
    15_000
  );
}

export async function syncSchoolData(
  mailboxCfg: AppSettings['mailbox']
): Promise<SchoolSyncPayload> {
  return await bridgeSchoolFetch<SchoolSyncPayload>(
    mailboxCfg,
    '/api/school/sync',
    { method: 'GET' },
    35_000
  );
}

export async function querySchoolViaBridge(
  mailboxCfg: AppSettings['mailbox'],
  kind: SchoolQueryKind,
  keyword = '',
  signal?: AbortSignal
): Promise<{ ok: boolean; kind: SchoolQueryKind; summary: string }> {
  const qs = new URLSearchParams({ kind });
  if (keyword.trim()) qs.set('q', keyword.trim());
  return await bridgeSchoolFetch(
    mailboxCfg,
    `/api/school/query?${qs.toString()}`,
    { method: 'GET' },
    25_000,
    signal
  );
}

function parseLocalIso(dateStr: string, timeStr?: string): string | null {
  const cleanDate = dateStr.trim().replace(/\//g, '-');
  const dMatch = cleanDate.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!dMatch) return null;
  const y = dMatch[1]!;
  const m = dMatch[2]!.padStart(2, '0');
  const d = dMatch[3]!.padStart(2, '0');
  if (timeStr) {
    const tMatch = timeStr.match(/(\d{1,2}):(\d{2})/);
    if (tMatch) {
      const hh = tMatch[1]!.padStart(2, '0');
      const mm = tMatch[2]!;
      return `${y}-${m}-${d}T${hh}:${mm}:00+08:00`;
    }
  }
  return `${y}-${m}-${d}T09:00:00+08:00`;
}

function parseDeadlineIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  const m = trimmed.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const y = m[1]!;
  const mo = m[2]!.padStart(2, '0');
  const d = m[3]!.padStart(2, '0');
  const hh = (m[4] ?? '23').padStart(2, '0');
  const mm = m[5] ?? '59';
  const ss = m[6] ?? '00';
  return `${y}-${mo}-${d}T${hh}:${mm}:${ss}+08:00`;
}

export interface SchoolSyncItemDraft {
  externalId: string;
  kind: Item['kind'];
  title: string;
  location?: string;
  notes?: string;
  startAt?: string | null;
  endAt?: string | null;
  dueAt?: string | null;
  tags: string[];
  completed?: boolean;
}

export function buildSchoolSyncDrafts(
  payload: SchoolSyncPayload,
  opts: { syncExams: boolean; syncHomework: boolean }
): SchoolSyncItemDraft[] {
  const drafts: SchoolSyncItemDraft[] = [];

  if (opts.syncExams) {
    for (const ex of payload.exams) {
      const name = ex.courseName.trim();
      if (!name) continue;
      const times = ex.examTime.match(/(\d{1,2}:\d{2})/g) ?? [];
      const startAt = parseLocalIso(ex.examDate, times[0]);
      const endAt = times[1] ? parseLocalIso(ex.examDate, times[1]) : null;
      const locParts = [ex.location.trim()];
      if (ex.seatNumber.trim()) locParts.push(`座号 ${ex.seatNumber.trim()}`);
      const location = locParts.filter(Boolean).join(' · ') || undefined;
      const extKey = `dzhz:exam:${payload.term ?? 'cur'}:${ex.courseCode || name}:${ex.examDate || 'tbd'}`;
      drafts.push({
        externalId: extKey,
        kind: 'event',
        title: `${name} 考试`,
        location,
        notes: [
          ex.examDate ? `日期：${ex.examDate}` : '',
          ex.examTime ? `时段：${ex.examTime}` : '',
          ex.courseCode ? `课程号：${ex.courseCode}` : '',
          '（来源：岱宗盒子教务同步）',
        ]
          .filter(Boolean)
          .join(' | '),
        startAt,
        endAt,
        dueAt: null,
        tags: ['考试', '教务'],
      });
    }
  }

  if (opts.syncHomework) {
    for (const hw of payload.homework) {
      const titleClean = hw.title.trim();
      if (!titleClean) continue;
      const courseClean = hw.courseName.trim();
      const dueAt = parseDeadlineIso(hw.deadline);
      const extKey = `dzhz:lms:${hw.courseId}:${hw.activityId}`;
      drafts.push({
        externalId: extKey,
        kind: 'task',
        title: courseClean ? `${courseClean}：${titleClean}` : titleClean,
        location: '思源学堂',
        notes: [
          hw.exam ? '类型：思源在线测试' : '类型：思源作业',
          hw.deadline ? `截止：${hw.deadline}` : '',
          '（来源：岱宗盒子思源学堂同步）',
        ]
          .filter(Boolean)
          .join(' | '),
        startAt: null,
        endAt: null,
        dueAt,
        tags: ['思源作业', hw.exam ? '测试' : '学业'],
        completed: hw.submitted,
      });
    }
  }

  return drafts;
}
