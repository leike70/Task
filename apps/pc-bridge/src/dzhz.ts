import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  SchoolExamEntry,
  SchoolHomeworkEntry,
  SchoolQueryKind,
  SchoolStatusSnapshot,
  SchoolSyncPayload,
} from '@shixiang/shared';
import { appendLog, loadOrCreateConfig } from './config.ts';

const DZHZ_TIMEOUT_MS = 20_000;

interface DzhzEnvelope<T> {
  code: number;
  data: T | null;
  message?: string;
}

interface ResolvedDzhzTarget {
  baseUrl: string;
  accessToken: string;
}

function readTokenFromServeProperties(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    const match = raw.match(/^\s*access_token\s*=\s*(.+)\s*$/m);
    if (match?.[1]) {
      const val = match[1].trim().replace(/\\([:=])/g, '$1');
      // Skip DPAPI/AES encrypted blobs stored by secureKeyValueStore (plaintext token is 43 chars Base64URL)
      if (/^[A-Za-z0-9_-]{32,80}$/.test(val)) return val;
    }
  } catch {
    // ignore
  }
  return null;
}

function autoDiscoverServeToken(): string {
  const home = os.homedir();
  const dzhzLog = path.join(home, '.shixiang-bridge', 'dzhz-server.log');
  try {
    if (fs.existsSync(dzhzLog)) {
      const raw = fs.readFileSync(dzhzLog, 'utf8');
      const m = raw.match(/\s+([A-Za-z0-9_-]{43})\s*$/m);
      if (m?.[1]) return m[1].trim();
    }
  } catch {
    // ignore
  }
  const appData = process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming');
  const localAppData = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
  const candidates = [
    path.join(home, '.shixiang-bridge', 'dzhz-token.txt'),
    path.join(home, '.local', 'share', 'xjtu-dzhz', 'serve.properties'),
    path.join(home, '.local', 'share', 'xjtu-toolbox', 'serve.properties'),
    path.join(appData, 'xjtu-dzhz', 'serve.properties'),
    path.join(appData, 'xjtu-toolbox', 'serve.properties'),
    path.join(appData, 'XJTUToolbox', 'serve.properties'),
    path.join(appData, 'dzhz', 'serve.properties'),
    path.join(localAppData, 'xjtu-toolbox', 'serve.properties'),
    path.join(localAppData, 'dzhz', 'serve.properties'),
    path.join(home, '.xjtu-toolbox', 'serve.properties'),
    path.join(home, '.dzhz', 'serve.properties'),
    path.join(home, '.config', 'xjtu-toolbox', 'serve.properties'),
  ];
  for (const p of candidates) {
    if (p.endsWith('.txt')) {
      try {
        if (fs.existsSync(p)) {
          const t = fs.readFileSync(p, 'utf8').trim();
          if (t) return t;
        }
      } catch {
        // ignore
      }
      continue;
    }
    const found = readTokenFromServeProperties(p);
    if (found) return found;
  }
  return '';
}

function resolveDzhzTarget(): ResolvedDzhzTarget {
  const cfg = loadOrCreateConfig();
  const baseUrl = (cfg.dzhz?.baseUrl || 'http://127.0.0.1:8123').replace(/\/+$/, '');
  const accessToken = cfg.dzhz?.accessToken?.trim() || autoDiscoverServeToken();
  return { baseUrl, accessToken };
}

async function dzhzFetch<T>(
  endpoint: string,
  init?: RequestInit,
  timeoutMs = DZHZ_TIMEOUT_MS
): Promise<{ httpStatus: number; envelope: DzhzEnvelope<T> }> {
  const { baseUrl, accessToken } = resolveDzhzTarget();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
  };
  const res = await fetch(`${baseUrl}${endpoint}`, {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
    signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text().catch(() => '');
  let parsed: DzhzEnvelope<T>;
  try {
    parsed = JSON.parse(text) as DzhzEnvelope<T>;
  } catch {
    parsed = { code: res.status, data: null, message: text.slice(0, 200) || `HTTP ${res.status}` };
  }
  return { httpStatus: res.status, envelope: parsed };
}

export async function getSchoolStatus(): Promise<SchoolStatusSnapshot> {
  const { baseUrl, accessToken } = resolveDzhzTarget();
  try {
    const statusRes = await fetch(`${baseUrl}/api/status`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4_000),
    });
    if (!statusRes.ok) {
      return {
        bridgeReachable: true,
        dzhzRunning: false,
        authenticated: false,
        mfaPending: false,
        baseUrl,
        message: `岱宗盒子本地服务返回 HTTP ${statusRes.status}`,
      };
    }
  } catch {
    return {
      bridgeReachable: true,
      dzhzRunning: false,
      authenticated: false,
      mfaPending: false,
      baseUrl,
      message: '未检测到本地岱宗盒子 serve 服务（请在电脑双击「电脑桥接助手.bat」按 4 启动）',
    };
  }

  if (!accessToken) {
    return {
      bridgeReachable: true,
      dzhzRunning: true,
      authenticated: false,
      mfaPending: false,
      baseUrl,
      message: '已检测到岱宗盒子服务，但缺少访问令牌（请用「电脑桥接助手.bat」按 4 自动同步令牌）',
    };
  }

  try {
    const [{ httpStatus, envelope: sessEnv }, { envelope: mfaEnv }] = await Promise.all([
      dzhzFetch<{ authenticated?: boolean }>('/api/session', { method: 'GET' }, 6_000),
      dzhzFetch<{
        pending?: boolean;
        siteName?: string | null;
        attemptsLeft?: number | null;
      }>('/api/session/mfa', { method: 'GET' }, 6_000),
    ]);

    if (httpStatus === 401) {
      return {
        bridgeReachable: true,
        dzhzRunning: true,
        authenticated: false,
        mfaPending: false,
        baseUrl,
        message: '岱宗盒子访问令牌不匹配，请重新用「电脑桥接助手.bat」按 4 同步令牌',
      };
    }

    const authenticated = Boolean(sessEnv.data?.authenticated);
    const mfaPending = Boolean(mfaEnv.data?.pending);
    return {
      bridgeReachable: true,
      dzhzRunning: true,
      authenticated,
      mfaPending,
      mfaSiteName: mfaEnv.data?.siteName ?? null,
      mfaAttemptsLeft: mfaEnv.data?.attemptsLeft ?? null,
      baseUrl,
      message: mfaPending
        ? `等待短信二次验证（${mfaEnv.data?.siteName ?? '统一身份认证'}）`
        : authenticated
          ? '岱宗盒子服务在线，校园账号已登录'
          : '岱宗盒子服务在线，请登录西交大统一身份认证账号',
    };
  } catch (err) {
    return {
      bridgeReachable: true,
      dzhzRunning: true,
      authenticated: false,
      mfaPending: false,
      baseUrl,
      message: `查询岱宗盒子会话失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function loginSchool(
  username: string,
  password: string
): Promise<{ ok: boolean; authenticated: boolean; message: string }> {
  appendLog('[school] 收到手机端校园账号登录请求');
  const { httpStatus, envelope } = await dzhzFetch<{ authenticated?: boolean }>(
    '/api/session/login',
    {
      method: 'POST',
      body: JSON.stringify({ username: username.trim(), password }),
    },
    45_000
  );
  const authenticated = Boolean(envelope.data?.authenticated);
  const ok = httpStatus >= 200 && httpStatus < 300 && envelope.code === 0 && authenticated;
  return {
    ok,
    authenticated,
    message: ok
      ? '登录成功，已建立校园会话'
      : envelope.message || `登录失败 (HTTP ${httpStatus})`,
  };
}

export async function logoutSchool(): Promise<{ ok: boolean; message: string }> {
  const { httpStatus, envelope } = await dzhzFetch<{ authenticated?: boolean }>(
    '/api/session/logout',
    { method: 'POST', body: '{}' },
    10_000
  );
  const ok = httpStatus >= 200 && httpStatus < 300 && envelope.code === 0;
  return { ok, message: ok ? '已退出校园会话' : envelope.message || `退出失败 (${httpStatus})` };
}

export async function getSchoolMfa(): Promise<{
  pending: boolean;
  siteName?: string | null;
  attemptsLeft?: number | null;
}> {
  const { envelope } = await dzhzFetch<{
    pending?: boolean;
    siteName?: string | null;
    attemptsLeft?: number | null;
  }>('/api/session/mfa', { method: 'GET' }, 8_000);
  return {
    pending: Boolean(envelope.data?.pending),
    siteName: envelope.data?.siteName ?? null,
    attemptsLeft: envelope.data?.attemptsLeft ?? null,
  };
}

export async function submitSchoolMfa(payload: {
  code?: string;
  cancel?: boolean;
}): Promise<{ ok: boolean; pending: boolean; message: string }> {
  const { httpStatus, envelope } = await dzhzFetch<{
    pending?: boolean;
    siteName?: string | null;
    attemptsLeft?: number | null;
  }>(
    '/api/session/mfa',
    { method: 'POST', body: JSON.stringify(payload) },
    15_000
  );
  const ok = httpStatus >= 200 && httpStatus < 300 && envelope.code === 0;
  return {
    ok,
    pending: Boolean(envelope.data?.pending),
    message: ok
      ? payload.cancel
        ? '已取消二次验证'
        : '验证码已提交'
      : envelope.message || `提交失败 (${httpStatus})`,
  };
}

export async function fetchSchoolSync(): Promise<SchoolSyncPayload> {
  const warnings: string[] = [];
  let term: string | undefined;
  let exams: SchoolExamEntry[] = [];
  let homework: SchoolHomeworkEntry[] = [];

  const [examsRes, lmsDueRes] = await Promise.allSettled([
    dzhzFetch<{ term?: string; exams?: SchoolExamEntry[] }>('/api/jwxt/exams', { method: 'GET' }, 25_000),
    dzhzFetch<{ items?: SchoolHomeworkEntry[] }>('/api/lms/due', { method: 'GET' }, 30_000),
  ]);

  if (examsRes.status === 'fulfilled' && examsRes.value.envelope.code === 0 && examsRes.value.envelope.data) {
    term = examsRes.value.envelope.data.term;
    exams = Array.isArray(examsRes.value.envelope.data.exams)
      ? examsRes.value.envelope.data.exams
      : [];
  } else {
    const msg =
      examsRes.status === 'fulfilled'
        ? examsRes.value.envelope.message || `HTTP ${examsRes.value.httpStatus}`
        : examsRes.reason instanceof Error
          ? examsRes.reason.message
          : String(examsRes.reason);
    warnings.push(`考试安排同步异常：${msg}`);
  }

  if (lmsDueRes.status === 'fulfilled' && lmsDueRes.value.envelope.code === 0 && lmsDueRes.value.envelope.data) {
    homework = Array.isArray(lmsDueRes.value.envelope.data.items)
      ? lmsDueRes.value.envelope.data.items
      : [];
  } else {
    const msg =
      lmsDueRes.status === 'fulfilled'
        ? lmsDueRes.value.envelope.message || `HTTP ${lmsDueRes.value.httpStatus}`
        : lmsDueRes.reason instanceof Error
          ? lmsDueRes.reason.message
          : String(lmsDueRes.reason);
    warnings.push(`思源学堂作业同步异常：${msg}`);
  }

  appendLog(
    `[school] 同步完成: exams=${exams.length}, homework=${homework.length}${warnings.length ? `, warnings=${warnings.length}` : ''}`
  );

  return {
    syncedAt: new Date().toISOString(),
    term,
    exams,
    homework,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

export async function querySchoolInfo(
  kind: SchoolQueryKind,
  keyword = ''
): Promise<{ ok: boolean; kind: SchoolQueryKind; summary: string; data?: unknown }> {
  const q = keyword.trim().toLowerCase();

  if (kind === 'exams') {
    const { envelope } = await dzhzFetch<{ term?: string; exams?: SchoolExamEntry[] }>(
      '/api/jwxt/exams',
      { method: 'GET' },
      20_000
    );
    if (envelope.code !== 0 || !envelope.data) {
      return { ok: false, kind, summary: envelope.message || '获取考试安排失败' };
    }
    const list = (envelope.data.exams ?? []).filter(
      (e) => !q || e.courseName.toLowerCase().includes(q) || e.location.toLowerCase().includes(q)
    );
    if (list.length === 0) {
      return { ok: true, kind, summary: `当前学期 (${envelope.data.term ?? '-'}) 暂无匹配的考试安排。`, data: [] };
    }
    const lines = list.map(
      (e) =>
        `- ${e.courseName} | 日期：${e.examDate || '待定'} ${e.examTime || ''} | 考场：${e.location || '待定'}${e.seatNumber ? `（座号 ${e.seatNumber}）` : ''}`
    );
    return {
      ok: true,
      kind,
      summary: `当前学期 (${envelope.data.term ?? '-'}) 考试安排（共 ${list.length} 场）：\n${lines.join('\n')}`,
      data: list,
    };
  }

  if (kind === 'homework') {
    const { envelope } = await dzhzFetch<{ items?: SchoolHomeworkEntry[] }>(
      '/api/lms/due',
      { method: 'GET' },
      25_000
    );
    if (envelope.code !== 0 || !envelope.data) {
      return { ok: false, kind, summary: envelope.message || '获取思源学堂作业失败' };
    }
    const list = (envelope.data.items ?? []).filter(
      (h) =>
        !q ||
        h.courseName.toLowerCase().includes(q) ||
        h.title.toLowerCase().includes(q)
    );
    if (list.length === 0) {
      return { ok: true, kind, summary: '思源学堂目前没有匹配的待提交作业/测试。', data: [] };
    }
    const lines = list.map(
      (h) =>
        `- [${h.submitted ? '已交' : '未交'}${h.exam ? '·测试' : '·作业'}] ${h.courseName} - ${h.title} | 截止：${h.deadline || '无明确截止'}`
    );
    return {
      ok: true,
      kind,
      summary: `思源学堂近期作业与测试（共 ${list.length} 项）：\n${lines.join('\n')}`,
      data: list,
    };
  }

  if (kind === 'schedule') {
    const [{ envelope: schedEnv }, { envelope: startEnv }] = await Promise.all([
      dzhzFetch<{
        term?: string;
        courses?: Array<{
          courseName: string;
          teacher: string;
          location: string;
          weekBits: string;
          dayOfWeek: number;
          startSection: number;
          endSection: number;
        }>;
      }>('/api/jwxt/schedule?merged=1', { method: 'GET' }, 20_000),
      dzhzFetch<{ startDate?: string; totalWeeks?: number }>('/api/jwxt/term-start', { method: 'GET' }, 10_000),
    ]);
    if (schedEnv.code !== 0 || !schedEnv.data) {
      return { ok: false, kind, summary: schedEnv.message || '获取课表失败' };
    }
    const dayNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const courses = (schedEnv.data.courses ?? []).filter(
      (c) =>
        !q ||
        c.courseName.toLowerCase().includes(q) ||
        c.teacher.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q)
    );
    const lines = courses.slice(0, 45).map((c) => {
      const weeks = c.weekBits
        ? [...c.weekBits]
            .map((ch, idx) => (ch === '1' ? idx + 1 : 0))
            .filter(Boolean)
            .join(',')
        : '';
      return `- ${dayNames[c.dayOfWeek] ?? `周${c.dayOfWeek}`} 第${c.startSection}-${c.endSection}节 | ${c.courseName} | 地点：${c.location || '待定'} | 教师：${c.teacher || '-'}${weeks ? ` | 周次：${weeks}` : ''}`;
    });
    const startNote = startEnv.data?.startDate ? `，开学第一周一：${startEnv.data.startDate}` : '';
    return {
      ok: true,
      kind,
      summary: `本学期 (${schedEnv.data.term ?? '-'}${startNote}) 课表（已合并调停课，共 ${courses.length} 条）：\n${lines.join('\n')}`,
      data: courses.slice(0, 45),
    };
  }

  if (kind === 'grades') {
    const { envelope } = await dzhzFetch<{
      grades?: Array<{
        courseName: string;
        coursePoint: number;
        score: string;
        gpa?: number | null;
        term: string;
      }>;
    }>('/api/jwxt/grades', { method: 'GET' }, 20_000);
    if (envelope.code !== 0 || !envelope.data) {
      return { ok: false, kind, summary: envelope.message || '获取成绩失败' };
    }
    const grades = (envelope.data.grades ?? []).filter(
      (g) => !q || g.courseName.toLowerCase().includes(q) || g.term.toLowerCase().includes(q)
    );
    const lines = grades
      .slice(0, 40)
      .map(
        (g) =>
          `- [${g.term}] ${g.courseName} | 成绩：${g.score} | 学分：${g.coursePoint}${typeof g.gpa === 'number' ? ` | 绩点：${g.gpa}` : ''}`
      );
    return {
      ok: true,
      kind,
      summary: `成绩记录（显示 ${lines.length}/${grades.length} 门）：\n${lines.join('\n')}`,
      data: grades.slice(0, 40),
    };
  }

  if (kind === 'notices') {
    const { envelope } = await dzhzFetch<unknown>('/api/notification/list', { method: 'GET' }, 15_000);
    if (envelope.code !== 0 || !envelope.data) {
      return { ok: false, kind, summary: envelope.message || '获取校园通知失败' };
    }
    const raw = JSON.stringify(envelope.data);
    return {
      ok: true,
      kind,
      summary: `校园最新通知数据：\n${raw.slice(0, 5000)}`,
      data: envelope.data,
    };
  }

  // emptyrooms
  const { envelope } = await dzhzFetch<unknown>('/api/emptyroom/rooms?source=live', { method: 'GET' }, 15_000);
  if (envelope.code !== 0 || !envelope.data) {
    const fallback = await dzhzFetch<unknown>('/api/emptyroom/cdn', { method: 'GET' }, 10_000);
    if (fallback.envelope.code !== 0 || !fallback.envelope.data) {
      return { ok: false, kind, summary: envelope.message || '获取空闲教室失败' };
    }
    return {
      ok: true,
      kind,
      summary: `空闲教室数据（缓存档）：\n${JSON.stringify(fallback.envelope.data).slice(0, 4500)}`,
      data: fallback.envelope.data,
    };
  }
  return {
    ok: true,
    kind,
    summary: `实时空闲教室数据：\n${JSON.stringify(envelope.data).slice(0, 4500)}`,
    data: envelope.data,
  };
}
