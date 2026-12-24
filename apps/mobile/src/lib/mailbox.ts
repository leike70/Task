import {
  createId,
  type AppSettings,
  type BridgeHeartbeat,
  type DispatchRecord,
  type MailboxDispatchCreateInput,
} from '@shixiang/shared';

const GIST_FILENAME = 'shixiang-mailbox.json';
const GIST_HEARTBEAT_TTL_MS = 15 * 60 * 1000;
const TUNNEL_STORAGE_KEY = 'shixiang_direct_tunnel_v1';

interface GistMailboxBlob {
  dispatches: DispatchRecord[];
  heartbeat: BridgeHeartbeat | null;
}

interface DirectTunnelState {
  url: string;
  token: string;
  active: boolean;
  lastGistRefreshAt: number;
}

const gistCache = new Map<string, { etag: string | null; blob: GistMailboxBlob }>();

let tunnelState: DirectTunnelState | null = loadSavedTunnel();

function loadSavedTunnel(): DirectTunnelState | null {
  try {
    const raw = localStorage.getItem(TUNNEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: string; token?: string };
    if (parsed.url && parsed.token) {
      return { url: parsed.url, token: parsed.token, active: false, lastGistRefreshAt: 0 };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveTunnelEndpoint(url: string, token: string, active: boolean): void {
  tunnelState = {
    url: url.replace(/\/+$/, ''),
    token,
    active,
    lastGistRefreshAt: Date.now(),
  };
  try {
    localStorage.setItem(
      TUNNEL_STORAGE_KEY,
      JSON.stringify({ url: tunnelState.url, token: tunnelState.token })
    );
  } catch {
    // ignore
  }
}

export function isDirectTunnelActive(): boolean {
  return Boolean(tunnelState?.active && tunnelState.url);
}

export function getActiveDirectTunnelUrl(): string | null {
  return tunnelState?.active ? tunnelState.url : null;
}

/**
 * Resolves a live direct HTTP endpoint (pc-bridge tunnel in gist mode, or configured HTTP baseUrl)
 * so auxiliary features like school/dzhz proxy can share the exact same authenticated tunnel.
 */
export async function resolveDirectBridgeEndpoint(
  cfg: AppSettings['mailbox'],
  forceRefresh = false
): Promise<{ url: string; token: string } | null> {
  if (!isMailboxConfigured(cfg)) return null;
  if (cfg.mode !== 'gist') {
    const url = cfg.baseUrl.trim().replace(/\/+$/, '');
    return url ? { url, token: cfg.token.trim() } : null;
  }
  if (forceRefresh || !tunnelState?.url || !tunnelState.active) {
    try {
      await readGistBlob(cfg, forceRefresh);
    } catch {
      // fall back to cached tunnel if present
    }
  }
  if (tunnelState?.url && tunnelState.token) {
    return { url: tunnelState.url, token: tunnelState.token };
  }
  return null;
}

function normalizeGistHeartbeat(hb: BridgeHeartbeat | null): BridgeHeartbeat {
  if (!hb) return { online: false, busy: false, lastSeenAt: '' };
  const ageMs = Date.now() - Date.parse(hb.lastSeenAt);
  const online = !Number.isNaN(ageMs) && ageMs < GIST_HEARTBEAT_TTL_MS;
  return {
    ...hb,
    online,
    busy: online ? hb.busy : false,
  };
}

function httpHeaders(token: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(token.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
  };
}

function gistHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token.trim()}`,
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function readGistBlob(
  cfg: AppSettings['mailbox'],
  bypassCache = false
): Promise<GistMailboxBlob> {
  const gistId = cfg.gistId?.trim() ?? '';
  const githubToken = cfg.githubToken?.trim() ?? '';
  if (!gistId || !githubToken) {
    throw new Error('请先在「设置」中填入 GitHub Gist ID 和 Token（或导入电脑配对 JSON）');
  }
  const cached = gistCache.get(gistId);
  const headers = gistHeaders(githubToken);
  if (!bypassCache && cached?.etag) {
    headers['If-None-Match'] = cached.etag;
  }
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    headers,
    cache: 'no-store',
  });
  if (res.status === 304 && cached) {
    return cached.blob;
  }
  if (!res.ok) {
    throw new Error(`读取云端 Gist 信箱失败 (${res.status})`);
  }
  const nextEtag = res.headers.get('etag');
  const data = (await res.json()) as {
    files?: Record<string, { content?: string }>;
  };
  const raw = data.files?.[GIST_FILENAME]?.content;
  let blob: GistMailboxBlob = { dispatches: [], heartbeat: null };
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<GistMailboxBlob>;
      blob = {
        dispatches: Array.isArray(parsed.dispatches) ? parsed.dispatches : [],
        heartbeat: parsed.heartbeat ?? null,
      };
    } catch {
      blob = { dispatches: [], heartbeat: null };
    }
  }
  gistCache.set(gistId, { etag: nextEtag ?? cached?.etag ?? null, blob });

  // Discover auto-published free zero-cooldown tunnel from PC bridge heartbeat
  if (blob.heartbeat?.directTunnelUrl && blob.heartbeat?.directTunnelToken) {
    const incomingUrl = blob.heartbeat.directTunnelUrl.replace(/\/+$/, '');
    if (!tunnelState || tunnelState.url !== incomingUrl) {
      saveTunnelEndpoint(incomingUrl, blob.heartbeat.directTunnelToken, true);
    } else {
      tunnelState.lastGistRefreshAt = Date.now();
    }
  }

  return blob;
}

async function writeGistBlob(cfg: AppSettings['mailbox'], blob: GistMailboxBlob): Promise<void> {
  const gistId = cfg.gistId?.trim() ?? '';
  const githubToken = cfg.githubToken?.trim() ?? '';
  if (!gistId || !githubToken) {
    throw new Error('请先在「设置」中填入 GitHub Gist ID 和 Token');
  }
  const trimmed: GistMailboxBlob = {
    heartbeat: blob.heartbeat,
    dispatches: blob.dispatches
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 60),
  };
  const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: gistHeaders(githubToken),
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(trimmed, null, 2),
        },
      },
    }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    if (res.status === 403 && /rate limit/i.test(text)) {
      throw new Error('GitHub 云端信箱临时写入限流，请确认电脑桥接在线（直连隧道无冷却）或稍后重试');
    }
    throw new Error(`写入云端 Gist 信箱失败 (${res.status}): ${text.slice(0, 160)}`);
  }
  const nextEtag = res.headers.get('etag');
  gistCache.set(gistId, { etag: nextEtag, blob: trimmed });
}

export function isMailboxConfigured(cfg: AppSettings['mailbox']): boolean {
  if (cfg.mode === 'gist') {
    return Boolean(cfg.gistId?.trim() && cfg.githubToken?.trim());
  }
  return Boolean(cfg.baseUrl.trim());
}

async function fetchHttpEndpointSnapshot(
  baseUrl: string,
  token: string,
  limit: number
): Promise<{ heartbeat: BridgeHeartbeat; dispatches: DispatchRecord[] }> {
  const base = baseUrl.replace(/\/+$/, '');
  const headers = httpHeaders(token);
  const [statusRes, listRes] = await Promise.all([
    fetchWithTimeout(`${base}/api/bridge/status`, { headers, cache: 'no-store' }, 6000),
    fetchWithTimeout(`${base}/api/dispatches?limit=${limit}`, { headers, cache: 'no-store' }, 6000),
  ]);
  if (!statusRes.ok || !listRes.ok) {
    throw new Error(`HTTP mailbox ${statusRes.status}/${listRes.status}`);
  }
  const heartbeat = (await statusRes.json()) as BridgeHeartbeat;
  const listData = (await listRes.json()) as { dispatches?: DispatchRecord[] };
  return { heartbeat, dispatches: listData.dispatches ?? [] };
}

export async function fetchBridgeStatus(
  cfg: AppSettings['mailbox']
): Promise<BridgeHeartbeat | null> {
  if (!isMailboxConfigured(cfg)) return null;

  if (cfg.mode === 'gist') {
    const blob = await readGistBlob(cfg);
    return normalizeGistHeartbeat(blob.heartbeat);
  }

  const base = cfg.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/bridge/status`, {
    headers: httpHeaders(cfg.token),
  });
  if (!res.ok) return null;
  return (await res.json()) as BridgeHeartbeat;
}

export async function createMailboxDispatch(
  cfg: AppSettings['mailbox'],
  payload: MailboxDispatchCreateInput
): Promise<DispatchRecord> {
  if (!isMailboxConfigured(cfg)) {
    throw new Error('请先在右上角「设置」中导入电脑配对信息（支持 4G/5G 外网 Gist 信箱或 HTTP 信箱）');
  }

  // Prefer free zero-cooldown direct tunnel whenever available in gist mode!
  if (cfg.mode === 'gist') {
    if (!tunnelState?.active) {
      try {
        await readGistBlob(cfg, false);
      } catch {
        // ignore discovery error
      }
    }
    if (tunnelState?.url && tunnelState.token) {
      try {
        const res = await fetchWithTimeout(
          `${tunnelState.url}/api/dispatches`,
          {
            method: 'POST',
            headers: httpHeaders(tunnelState.token),
            body: JSON.stringify(payload),
          },
          8000
        );
        if (res.ok) {
          tunnelState.active = true;
          const data = (await res.json()) as { dispatch: DispatchRecord };
          return data.dispatch;
        }
      } catch {
        if (tunnelState) tunnelState.active = false;
      }
    }

    // Fallback: write to Private Gist offline queue (when PC is offline/sleeping)
    const blob = await readGistBlob(cfg, true);
    const now = new Date().toISOString();
    const record: DispatchRecord = {
      id: payload.id || createId('dsp'),
      kind: payload.kind ?? 'item_task',
      title: payload.title.trim(),
      prompt: payload.prompt.trim(),
      itemId: payload.itemId,
      quickActionId: payload.quickActionId,
      intakeId: payload.intakeId,
      permission: payload.permission === 'full' ? 'full' : 'restricted',
      sessionId: payload.sessionId,
      attachments: payload.attachments?.slice(0, 4),
      existingItemsSummary: payload.existingItemsSummary,
      status: 'queued',
      progressMessage: '已入云端队列，等待电脑版 DSH 领单…',
      createdAt: now,
      updatedAt: now,
    };
    blob.dispatches = [record, ...blob.dispatches.filter((d) => d.id !== record.id)];
    await writeGistBlob(cfg, blob);
    return record;
  }

  const base = cfg.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/dispatches`, {
    method: 'POST',
    headers: httpHeaders(cfg.token),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`派单失败 (${res.status}): ${text.slice(0, 180)}`);
  }
  const data = (await res.json()) as { dispatch: DispatchRecord };
  return data.dispatch;
}

export async function cancelMailboxDispatch(
  cfg: AppSettings['mailbox'],
  dispatchId: string
): Promise<DispatchRecord | null> {
  if (!isMailboxConfigured(cfg) || !dispatchId.trim()) return null;

  if (cfg.mode === 'gist') {
    let cancelledViaTunnel: DispatchRecord | null = null;
    if (tunnelState?.url && tunnelState.token) {
      try {
        const res = await fetchWithTimeout(
          `${tunnelState.url}/api/dispatches/${encodeURIComponent(dispatchId)}/cancel`,
          {
            method: 'POST',
            headers: httpHeaders(tunnelState.token),
          },
          6000
        );
        if (res.ok) {
          tunnelState.active = true;
          const data = (await res.json()) as { dispatch?: DispatchRecord };
          if (data.dispatch) {
            cancelledViaTunnel = data.dispatch;
            return cancelledViaTunnel;
          }
        }
      } catch {
        if (tunnelState) tunnelState.active = false;
      }
    }

    // Fallback or offline-queued Gist dispatch: mark cancelled in Private Gist so bridge stops or skips it
    try {
      const blob = await readGistBlob(cfg, true);
      const target = blob.dispatches.find((d) => d.id === dispatchId);
      if (!target) return cancelledViaTunnel;
      if (
        target.status === 'completed' ||
        target.status === 'failed' ||
        target.status === 'cancelled'
      ) {
        return target;
      }
      const now = new Date().toISOString();
      const updated: DispatchRecord = {
        ...target,
        status: 'cancelled',
        progressMessage: '已由手机端手动终止',
        error: '任务已手动终止',
        attachments: undefined,
        updatedAt: now,
        completedAt: now,
      };
      blob.dispatches = blob.dispatches.map((d) => (d.id === dispatchId ? updated : d));
      await writeGistBlob(cfg, blob);
      return updated;
    } catch {
      return cancelledViaTunnel;
    }
  }

  const base = cfg.baseUrl.replace(/\/+$/, '');
  const res = await fetchWithTimeout(
    `${base}/api/dispatches/${encodeURIComponent(dispatchId)}/cancel`,
    {
      method: 'POST',
      headers: httpHeaders(cfg.token),
    },
    7000
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`终止派单失败 (${res.status}): ${text.slice(0, 140)}`);
  }
  const data = (await res.json()) as { dispatch?: DispatchRecord };
  return data.dispatch ?? null;
}

export async function fetchMailboxDispatches(
  cfg: AppSettings['mailbox'],
  limit = 40
): Promise<DispatchRecord[]> {
  if (!isMailboxConfigured(cfg)) return [];

  if (cfg.mode === 'gist') {
    const blob = await readGistBlob(cfg);
    return blob.dispatches.slice(0, limit);
  }

  const base = cfg.baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${base}/api/dispatches?limit=${limit}`, {
    headers: httpHeaders(cfg.token),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { dispatches: DispatchRecord[] };
  return data.dispatches ?? [];
}

export async function pollMailboxSnapshot(
  cfg: AppSettings['mailbox'],
  limit = 40
): Promise<{
  heartbeat: BridgeHeartbeat | null;
  dispatches: DispatchRecord[];
  directTunnelActive: boolean;
}> {
  if (!isMailboxConfigured(cfg)) {
    return { heartbeat: null, dispatches: [], directTunnelActive: false };
  }

  if (cfg.mode === 'gist') {
    // Periodically refresh Gist ETag (0 quota on 304) to discover updated tunnel URLs after PC reboot
    const shouldRefreshGist =
      !tunnelState?.active || Date.now() - (tunnelState.lastGistRefreshAt ?? 0) > 60_000;

    let gistBlob: GistMailboxBlob | null = null;
    if (shouldRefreshGist) {
      try {
        gistBlob = await readGistBlob(cfg, false);
      } catch {
        // continue to try direct tunnel if already known
      }
    }

    if (tunnelState?.url && tunnelState.token) {
      try {
        const direct = await fetchHttpEndpointSnapshot(tunnelState.url, tunnelState.token, limit);
        tunnelState.active = true;
        // Merge any offline Gist dispatches with live direct-tunnel dispatches
        const merged = new Map<string, DispatchRecord>();
        for (const d of gistBlob?.dispatches ?? []) merged.set(d.id, d);
        for (const d of direct.dispatches) merged.set(d.id, d);
        return {
          heartbeat: direct.heartbeat,
          dispatches: [...merged.values()]
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
            .slice(0, limit),
          directTunnelActive: true,
        };
      } catch {
        tunnelState.active = false;
      }
    }

    const blob = gistBlob ?? (await readGistBlob(cfg, false));
    return {
      heartbeat: normalizeGistHeartbeat(blob.heartbeat),
      dispatches: blob.dispatches.slice(0, limit),
      directTunnelActive: false,
    };
  }

  const snap = await fetchHttpEndpointSnapshot(cfg.baseUrl, cfg.token, limit);
  return {
    heartbeat: snap.heartbeat,
    dispatches: snap.dispatches,
    directTunnelActive: true,
  };
}
